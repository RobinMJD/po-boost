// dev/scripts/package.mjs: the release archive and the checks it passes first.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { checkRelease, zip, unzip, netRuleProblems, pngTexts, talentiaFunctionProblems, EXTENSION, CHANGELOG, EXAMPLE_ORG, RELEASED_CONFIG } from '../../scripts/package.mjs';
import { TalentiaClient } from '../../../extension/lib/talentia/client.js';
import * as netRules from '../../../extension/lib/net-rules.js';
import { CONFIG } from '../../../extension/config.js';
import { buildDevExtension } from '../../scripts/build-dev.mjs';

const { headerRules } = netRules;

// A copy of the files of extension/ a release holds, in a folder of its own, for `fn(dir)`.
async function releaseCopy(fn) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'po-boost-release-'));
  try {
    const { files } = await checkRelease(EXTENSION);
    for (const [name, data] of files) {
      await mkdir(path.dirname(path.join(tmp, name)), { recursive: true });
      await writeFile(path.join(tmp, name), data);
    }
    return await fn(tmp, files);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

// A PNG chunk of `type` holding `body`.
function pngChunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

// `png` with `chunks` before its end (IEND, its last 12 bytes).
const withChunks = (png, ...chunks) => Buffer.concat([png.subarray(0, -12), ...chunks, png.subarray(-12)]);

describe('release', () => {
  it('extension/ passes every release check: no organization built in, access asked for at setup', async () => {
    const { files, version, problems } = await checkRelease(EXTENSION, { changelog: await readFile(CHANGELOG, 'utf8') });
    assert.deepEqual(problems, []);
    for (const name of ['THIRD_PARTY_NOTICES.txt', 'manifest.json', 'boot.js', 'org.js', '_locales/en_US/messages.json', '_locales/fr/messages.json']) assert.ok(files.has(name), name);
    assert.deepEqual({ ...CONFIG }, { environment: 'production', org: null });
    const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
    assert.deepEqual([manifest.host_permissions, manifest.optional_host_permissions], [undefined, ['https://*/*']]);
    // unlimitedStorage (1.64.1): what PO Boost keeps is not cut at the browser's 10 MB.
    // alarms (1.66): the icon's counts and the month-end reminder; notifications, optional: asked as the reminder is turned
    // on, so that the update never turns PO Boost off until accepted. scripting (1.75): the page script registered on the
    // sites of the services the user allowed (no warning: it needs their host permission too); no static content script.
    assert.deepEqual(manifest.permissions, ['storage', 'unlimitedStorage', 'declarativeNetRequestWithHostAccess', 'cookies', 'tabGroups', 'alarms', 'scripting']);
    assert.deepEqual([manifest.content_scripts, manifest.externally_connectable], [undefined, { ids: [] }]);
    // identity and identity.email (1.99), optional too: asked only as a user turns on what needs a work account.
    assert.deepEqual(manifest.optional_permissions, ['notifications', 'identity', 'identity.email']);
    assert.equal(files.get('config.js').toString('utf8'), RELEASED_CONFIG);
    assert.match(manifest.content_security_policy.extension_pages, /(^|; )connect-src 'self' https:(;|$)/);
    assert.ok((await checkRelease(EXTENSION, { changelog: '| 0.0.1 | x |' })).problems.includes(`CHANGELOG.md: no line for ${version}`));
  });

  it('refuses a development build, and any file a release does not hold', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'po-boost-release-'));
    try {
      const dir = await buildDevExtension({ base: 'http://127.0.0.1:8787', out: path.join(tmp, 'ext') });
      await writeFile(path.join(dir, 'capture.har'), '{}');
      const { problems } = await checkRelease(dir);
      for (const expected of [/^capture\.har: not a file a release holds$/, /^\.po-boost-dev-build: not a file a release holds$/, /^manifest\.json: name is not "PO Boost"$/,
        /^manifest\.json: host_permissions is not expected$/, /^manifest\.json: security policy, connect-src is not 'self' https:$/,
        /^config\.js: not the production configuration \(no organization built in\)$/, /^config\.js: a local server$/]) {
        assert.ok(problems.some((p) => expected.test(p)), `${expected} in ${JSON.stringify(problems)}`);
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('network rules: only PO Boost\'s own XHR to Talentia\'s paths and VDoc\'s pages (GET), Origin and Referer only; a release refuses any other', async () => {
    const id = 'abcdefghijklmnopabcdefghijklmnop';
    // A release has no server of its own: the rules it would install are checked for placeholder addresses of an organization.
    assert.deepEqual([EXAMPLE_ORG.baseUrl, EXAMPLE_ORG.vdocBaseUrl], ['https://example.finance.talentiacloud.com', 'https://vdoc-example.fr.saas-talentia.eu']);
    const [finance, vdoc, vdocPost, ...more] = headerRules(EXAMPLE_ORG, id);
    assert.deepEqual(more, []);
    assert.deepEqual(finance.condition, { initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], regexFilter: '^https://example\\.finance\\.talentiacloud\\.com/(talentiafinance|talentiaAdmin)/' });
    assert.deepEqual(vdoc.condition, { initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], urlFilter: '|https://vdoc-example.fr.saas-talentia.eu/vdoc/', requestMethods: ['get'] });
    assert.deepEqual(vdocPost.condition, { initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], urlFilter: '|https://vdoc-example.fr.saas-talentia.eu/vdoc/navigation|', requestMethods: ['post'] });
    // A POST is rewritten at the forms' address alone: urlFilter with `|` at both ends is a whole-address match.
    const matches = (rule, url, method) => {
      const { urlFilter, requestMethods } = rule.condition;
      const anchored = urlFilter.slice(1).replace(/\|$/, '');
      return requestMethods.includes(method) && (urlFilter.endsWith('|') ? url === anchored : url.startsWith(anchored));
    };
    const posted = (url) => [vdoc, vdocPost].some((r) => matches(r, url, 'post'));
    const base = 'https://vdoc-example.fr.saas-talentia.eu';
    assert.equal(posted(`${base}/vdoc/navigation`), true);
    for (const other of [`${base}/vdoc/easysite/`, `${base}/vdoc/navigation/x`, `${base}/vdoc/navigationx`, `${base}/vdocx/navigation`, 'https://evil.example/vdoc/navigation', `${base}.evil.example/vdoc/navigation`]) {
      assert.equal(posted(other), false, other);
    }
    assert.equal(matches(vdoc, `${base}/vdoc/easysite/`, 'get'), true);
    assert.deepEqual(finance.action.requestHeaders.map((x) => [x.header, x.value]), [['Origin', 'https://example.finance.talentiacloud.com'], ['Referer', 'https://example.finance.talentiacloud.com/talentiafinance/']]);
    for (const rule of [vdoc, vdocPost]) assert.deepEqual(rule.action.requestHeaders.map((x) => [x.header, x.value]), [['Origin', base], ['Referer', EXAMPLE_ORG.vdocOrdersUrl]]);
    assert.throws(() => headerRules(EXAMPLE_ORG, '*'), /not an extension id/);
    const background = await readFile(path.join(EXTENSION, 'background.js'), 'utf8');
    const source = await readFile(path.join(EXTENSION, 'lib/net-rules.js'), 'utf8');
    assert.deepEqual(netRuleProblems(background, netRules, { source }), []);
    const problems = (m, bg = background) => netRuleProblems(bg, m);
    const changed = (change) => ({ ...netRules, headerRules: (c, x) => headerRules(c, x).map((r, i) => change(r, i, c)) });
    const widened = (change) => changed((r, i) => (i ? r : change(r)));
    const onVdoc = (change) => changed((r, i) => (i ? change(r) : r));
    const header = (r, name, patch) => ({ ...r, action: { ...r.action, requestHeaders: r.action.requestHeaders.map((x) => (x.header === name ? { ...x, ...patch } : x)) } });
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, initiatorDomains: undefined } })))[0], /not only PO Boost's own XHR/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, resourceTypes: ['xmlhttprequest', 'main_frame'] } })))[0], /not only PO Boost's own XHR/);
    assert.match(problems(widened((r) => ({ ...r, condition: { initiatorDomains: r.condition.initiatorDomains, resourceTypes: ['xmlhttprequest'], urlFilter: '|https://' } })))[0], /not limited to the organization's servers/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, regexFilter: '^https://example\\.finance\\.talentiacloud\\.com\\.evil\\.example/' } })))[0], /not limited to the organization's servers/);
    assert.match(problems(widened((r) => ({ ...r, action: { ...r.action, requestHeaders: [...r.action.requestHeaders, { header: 'Cookie', operation: 'set', value: 'x' }] } })))[0], /more than Origin and Referer/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, excludedInitiatorDomains: ['x'] } })))[0], /excludedInitiatorDomains is not expected/);
    // Finance's whole server, not its two paths.
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, regexFilter: r.condition.regexFilter.replace('(talentiafinance|talentiaAdmin)/', '') } })))[0],
      /rule 1 is not limited to the organization's servers, on PO Boost's paths \(example\.finance\.talentiacloud\.com\)/);
    // Any other Origin or Referer, or another operation than setting them.
    assert.match(problems(widened((r) => header(r, 'Origin', { value: 'https://elsewhere.example.com' })))[0], /rule 1 does not set the Origin and Referer of the organization's own pages/);
    assert.match(problems(onVdoc((r) => header(r, 'Referer', { value: 'https://vdoc-example.fr.saas-talentia.eu/' })))[0], /rule 2 does not set the Origin and Referer of the organization's own pages/);
    assert.match(problems(widened((r) => header(r, 'Referer', { operation: 'append' })))[0], /rule 1 does not only set Origin and Referer/);
    assert.match(problems(widened((r) => header(r, 'Origin', { operation: 'remove', value: undefined })))[0], /rule 1 does not only set Origin and Referer/);
    // VDoc's pages and forms, nothing else.
    const anyMethod = (r) => ({ ...r, condition: Object.fromEntries(Object.entries(r.condition).filter(([key]) => key !== 'requestMethods')) });
    assert.match(problems(onVdoc(anyMethod))[0], /rule 2 is not limited to VDoc's pages \(GET\)/);
    assert.match(problems(onVdoc((r) => ({ ...r, condition: { ...r.condition, requestMethods: ['get', 'post'] } })))[0], /rule 2 is not limited to VDoc's pages \(GET\)/);
    const onPost = (change) => changed((r) => (r.id === 3 ? change(r) : r));
    assert.match(problems(onPost((r) => ({ ...r, condition: { ...r.condition, requestMethods: ['post', 'put'] } })))[0], /rule 3 is not limited to VDoc's forms \(POST\)/);
    assert.match(problems(onPost((r) => ({ ...r, condition: { ...r.condition, urlFilter: r.condition.urlFilter.replace('navigation|', '') } })))[0], /rule 3 is not limited to the organization's servers/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, requestMethods: ['post'] } })))[0], /rule 1, requestMethods is not expected/);
    // Exactly the rules expected: their ids and priorities, nothing more in them, no more of them.
    assert.match(problems(widened((r) => ({ ...r, id: 7 })))[0], /rule 1 is not rule 1 of priority 1/);
    assert.match(problems(widened((r) => ({ ...r, priority: 9 })))[0], /rule 1 is not rule 1 of priority 1/);
    assert.match(problems(widened((r) => ({ ...r, action: { ...r.action, requestHeaders: r.action.requestHeaders.map((x) => ({ ...x, excludedValues: ['x'] })) } })))[0], /rule 1 is not the rule expected/);
    assert.match(problems({ ...netRules, headerRules: (c, x) => [...headerRules(c, x), headerRules(c, x)[0]] })[0], /not one rule for Talentia and two for VDoc/);
    assert.match(problems({ ...netRules, VDOC_RULE_ID: 3 })[0], /HEADER_RULE_ID, VDOC_RULE_ID and VDOC_POST_RULE_ID are not 1, 2 and 3/);
    // Right for the example alone, or for a test id alone: another organization, one without VDoc, the store's id are checked too.
    const exampleOnly = { ...netRules, headerRules: (c, x) => (c === EXAMPLE_ORG ? headerRules(c, x) : headerRules(c, x).map((r) => ({ ...r, condition: { ...r.condition, regexFilter: undefined, urlFilter: '|https://' } }))) };
    assert.match(problems(exampleOnly)[0], /not limited to the organization's servers, on PO Boost's paths \(other-tenant\.finance\.talentiacloud\.com\)/);
    const withoutVdoc = { ...netRules, headerRules: (c, x) => (c.vdocBaseUrl ? headerRules(c, x) : [...headerRules(c, x), { ...headerRules(EXAMPLE_ORG, x)[1] }]) };
    assert.match(problems(withoutVdoc)[0], /not one rule for Talentia \(finance\.example\.net:8443\)/);
    const store = 'dpganijiingbehknahhmijpklbanpmaj';
    assert.match(problems({ ...netRules, headerRules: (c, x) => headerRules(c, x === store ? 'a'.repeat(32) : x) })[0], /not only PO Boost's own XHR/);
    // lib/net-rules.js is pure: it cannot tell the browser from the release's check.
    assert.deepEqual(netRuleProblems(background, netRules, { source: `${source}\nexport const inBrowser = typeof chrome === 'object';\n` }), ['lib/net-rules.js: not pure (it reads its environment)']);

    // background.js: lib/net-rules.js's rules, installed by one call, in any layout.
    const reformatted = background.replace(/await chrome\.declarativeNetRequest\.updateDynamicRules\(\{ removeRuleIds: \[HEADER_RULE_ID, VDOC_RULE_ID, VDOC_POST_RULE_ID\], addRules \}\);/,
      'await chrome\n    .declarativeNetRequest\n    .updateDynamicRules({\n      removeRuleIds: [HEADER_RULE_ID, VDOC_RULE_ID, VDOC_POST_RULE_ID],\n      addRules,\n    });')
      .replace("vdocBaseUrl: org.vdoc?.url || ''", 'vdocBaseUrl: org.vdoc?.url || ""');
    assert.notEqual(reformatted, background);
    assert.deepEqual(problems(netRules, reformatted), []);
    const rules = /not only from lib\/net-rules\.js/;
    assert.match(problems(netRules, `${background}\nchrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ action: { type: 'modifyHeaders' } }] });`)[0], rules);
    assert.match(problems(netRules, background.replace(/const addRules = org && !org\.demo/, 'const addRules = org'))[0], rules, 'never for the demo');
    assert.match(problems(netRules, background.replace(': [];', ": [{ id: 1, action: { type: 'modify' + 'Headers' } }];"))[0], rules, 'nothing in the demo');
    assert.match(problems(netRules, background.replace('chrome.runtime.id)', "'abcdefghijklmnopabcdefghijklmnop')"))[0], rules, 'PO Boost\'s own id');
    // A second call, its names made of pieces.
    const pieces = "\nchrome.declarativeNetRequest['update' + 'DynamicRules']({ ['add' + 'Rules']: [{ id: 3, action: { type: 'modify' + 'Headers' } }] });\n";
    assert.match(problems(netRules, `${background}${pieces}`)[0], rules);
    const tricks = [
      "\nchrome['declarative' + 'NetRequest']['update' + 'Dynamic' + 'Rules']({});\n",
      "\nconst api = chrome;\napi['declarative' + 'NetRequest'];\n",
      "\nglobalThis['chr' + 'ome']['declarative' + 'NetRequest'];\n",
      "\nself.chrome;\n",
      "\nReflect.get(chrome, 'x');\n",
      "\nchrome?.['declarative' + 'NetRequest'];\n",
      "\n\\u0063hrome.storage;\n",
      // Of chrome.management, getSelf alone (1.66).
      "\nchrome.management.uninstallSelf();\n",
    ];
    for (const trick of tricks) {
      assert.ok(problems(netRules, `${background}${trick}`).includes('background.js: the browser\'s APIs reached other than by their names'), trick);
    }
    // The call replaced by one reached by its pieces.
    const replaced = background.replace('chrome.declarativeNetRequest.updateDynamicRules(', "chrome.declarativeNetRequest['update' + 'DynamicRules'](");
    assert.ok(problems(netRules, replaced).includes('background.js: network rules not only from lib/net-rules.js'));
    assert.ok(problems(netRules, replaced).includes('background.js: the browser\'s APIs reached other than by their names'));
  });

  it('refuses network rules installed elsewhere than background.js, and leaks in text or in a PNG\'s texts', async () => {
    await releaseCopy(async (dir, files) => {
      const at = (...parts) => parts.join('@');
      const leaks = [
        ["fetch('HTTP://example.com/');", 'an http:// address'],
        [`const to = '${at('user', 'example.com.attacker.test')}';`, 'an e-mail address'],
        [`const key = '${['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')}';`, 'a private key'],
        [`const gh = '${`gh${'p'}_${'a1B2'.repeat(9)}`}';`, 'a GitHub token'],
        [`const pat = '${`github_${'pat'}_${'A1b2_'.repeat(8)}`}';`, 'a GitHub token'],
        [`const aws = '${`AK${'IA'}${'ABCD1234EFGH5678'}`}';`, 'an AWS access key'],
        [`const slack = '${`xo${'xb'}-1234567890-abcdef`}';`, 'a Slack token'],
        [`const google = '${`AI${'za'}${'Sy0123456789abcdefghijklmnopqrstuv-'}`}';`, 'a Google API key'],
      ];
      for (const [i, [code, what]] of leaks.entries()) {
        await writeFile(path.join(dir, `lib/leak-${i}.js`), `${code}\n`);
        const { problems } = await checkRelease(dir);
        assert.deepEqual(problems, [`lib/leak-${i}.js: ${what}`], code);
        await rm(path.join(dir, `lib/leak-${i}.js`));
      }
      // The reserved example domains, whole, and the XML namespaces stay allowed, in any case.
      await writeFile(path.join(dir, 'lib/fine.js'), [
        `// ${at('ana', 'example.com')}, ${at('Bo', 'Mail.Example.ORG')}. Write to ${at('cy', 'example.net')}.`,
        "const ns = ['http://www.w3.org/2000/svg', 'HTTP://schemas.openxmlformats.org/package/2006/relationships', 'https://example.com/'];", ''].join('\n'));
      assert.deepEqual((await checkRelease(dir)).problems, []);
      await writeFile(path.join(dir, 'lib/fine.js'), "export const rules = (api) => api.declarativeNetRequest.getDynamicRules();\n");
      assert.deepEqual((await checkRelease(dir)).problems, ['lib/fine.js: network rules outside background.js']);
      await rm(path.join(dir, 'lib/fine.js'));

      // A PNG's texts: read as plain, compressed (zTXt) or international (iTXt, compressed or not); EXIF refused.
      const png = files.get('icons/icon16.png');
      const latin = (text) => Buffer.from(text, 'latin1');
      const icons = {
        'icons/icon16.png': withChunks(png, pngChunk('tEXt', latin(`Author\0${at('someone', 'corp.example.co')}`)), pngChunk('tEXt', latin('Software\0PO Boost'))),
        'icons/icon32.png': withChunks(png, pngChunk('zTXt', Buffer.concat([latin('Comment\0\0'), deflateSync(latin(`token gh${'s'}_${'Zz9'.repeat(12)}`))]))),
        'icons/icon48.png': withChunks(png, pngChunk('iTXt', Buffer.concat([latin('Description\0\x01\0fr\0Clé\0'), deflateSync(Buffer.from(['-----BEGIN', 'PRIVATE KEY-----'].join(' ')))]))),
        'icons/icon128.png': withChunks(png, pngChunk('iTXt', Buffer.concat([latin('Source\0\0\0\0\0'), Buffer.from('see HTTP://intranet.example.com/x')])), pngChunk('eXIf', Buffer.from('MM\0*'))),
      };
      for (const [name, data] of Object.entries(icons)) await writeFile(path.join(dir, name), data);
      assert.deepEqual((await checkRelease(dir)).problems.sort(), [
        'icons/icon128.png: EXIF data', 'icons/icon128.png: an http:// address', 'icons/icon16.png: an e-mail address',
        'icons/icon32.png: a GitHub token', 'icons/icon48.png: a private key',
      ]);
      assert.deepEqual(pngTexts(icons['icons/icon16.png']).texts[1], 'Software\nPO Boost');
      // Not a whole PNG: cut short, data after its end, a compressed text that cannot be read.
      await writeFile(path.join(dir, 'icons/icon16.png'), png.subarray(0, -6));
      await writeFile(path.join(dir, 'icons/icon32.png'), Buffer.concat([png, Buffer.from('PK\x03\x04')]));
      await writeFile(path.join(dir, 'icons/icon48.png'), withChunks(png, pngChunk('zTXt', latin('Comment\0\0not deflated'))));
      await writeFile(path.join(dir, 'icons/icon128.png'), files.get('icons/icon128.png'));
      assert.deepEqual((await checkRelease(dir)).problems.sort(), ['icons/icon16.png: not a whole PNG', 'icons/icon32.png: not a whole PNG', 'icons/icon48.png: a PNG text that cannot be read']);
    });
  });

  it('refuses a manifest key a release does not have, other host access, and a missing start file', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'po-boost-release-'));
    try {
      const { files } = await checkRelease(EXTENSION);
      for (const [name, data] of files) {
        await mkdir(path.dirname(path.join(tmp, name)), { recursive: true });
        await writeFile(path.join(tmp, name), data);
      }
      const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
      await writeFile(path.join(tmp, 'manifest.json'), JSON.stringify({
        ...manifest, options_page: 'app.html', commands: {}, storage: { managed_schema: 'other.json' }, host_permissions: ['https://*/*'], optional_host_permissions: ['https://*/*', 'http://*/*'],
        permissions: manifest.permissions.filter((p) => p !== 'unlimitedStorage').concat('downloads'), optional_permissions: ['notifications', 'downloads'],
      }));
      await rm(path.join(tmp, 'org.js'));
      // The store lists PO Boost in the languages of _locales (1.64.3): each one complete, its description within 132 characters.
      await rm(path.join(tmp, '_locales/fr'), { recursive: true });
      const english = JSON.parse(files.get('_locales/en_US/messages.json').toString('utf8'));
      await writeFile(path.join(tmp, '_locales/en_US/messages.json'), JSON.stringify({ description: { message: 'x'.repeat(133) } }));
      const { problems } = await checkRelease(tmp);
      assert.ok(english.description.message.length <= 132);
      for (const expected of ['manifest.json: options_page is not expected', 'manifest.json: commands is not expected', 'manifest.json: storage is not managed-schema.json', 'manifest.json: host_permissions is not expected',
        '_locales/fr/messages.json: missing', '_locales/en_US/messages.json: no actionTitle', '_locales/en_US/messages.json: description over 132 characters',
        'manifest.json: optional host permissions are not https://*/*', 'org.js: missing',
        'manifest.json: permissions are not storage, unlimitedStorage, declarativeNetRequestWithHostAccess, cookies, tabGroups, alarms, scripting',
        'manifest.json: optional permissions are not notifications, identity, identity.email']) {
        assert.ok(problems.includes(expected), `${expected} in ${JSON.stringify(problems)}`);
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('keeps the page script on services\' sites to its channel and requests, every message checked; no other extension or site heard (1.75)', async () => {
    await releaseCopy(async (dir, files) => {
      const page = files.get('service/page.js').toString('utf8');
      await writeFile(path.join(dir, 'service/page.js'), `${page}\nconst seen = document.title;\n`);
      assert.deepEqual((await checkRelease(dir)).problems, ['service/page.js: reads the page or makes another kind of request']);
      await writeFile(path.join(dir, 'service/page.js'), page.replace("chrome.storage.local.get(['dataLock', 'dataGeneration'])", 'chrome.storage.local.get(null)'));
      assert.deepEqual((await checkRelease(dir)).problems, ['service/page.js: reads more of what PO Boost keeps than its lock and generation']);
      await writeFile(path.join(dir, 'service/page.js'), page.replace('sender.id !== chrome.runtime.id', 'false'));
      assert.deepEqual((await checkRelease(dir)).problems, ['service/page.js: a message is not checked']);
      // 1.75.1: a request with a path the page's <base> could send elsewhere, or a helper not bound to the origin.
      await writeFile(path.join(dir, 'service/page.js'), page.replace('fetch(sameOriginUrl(req.path)', 'fetch(req.path'));
      assert.deepEqual((await checkRelease(dir)).problems, ['service/page.js: a request not bound to the service\'s origin']);
      await writeFile(path.join(dir, 'service/page.js'), page.replace("if (url.origin !== ORIGIN) throw new Error('refused');", ''));
      assert.deepEqual((await checkRelease(dir)).problems, ['service/page.js: a request not bound to the service\'s origin']);
      await writeFile(path.join(dir, 'service/page.js'), page.replace('const fromOrigin', 'let ORIGIN2 = 1; const fromOrigin').replace("url.origin !== ORIGIN)", "url.origin !== (ORIGIN = location.origin))"));
      assert.ok((await checkRelease(dir)).problems.includes('service/page.js: a request not bound to the service\'s origin'));
      await writeFile(path.join(dir, 'service/page.js'), page);
      const background = files.get('background.js').toString('utf8');
      await writeFile(path.join(dir, 'background.js'), `${background}\nchrome.runtime.onMessageExternal.addListener(() => {});\n`);
      assert.ok((await checkRelease(dir)).problems.includes('background.js: listens to other extensions or sites'));
    });
  });

  it('refuses a config.js that is not the released one to the byte, even when its configuration is', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'po-boost-release-'));
    try {
      const { files } = await checkRelease(EXTENSION);
      for (const [name, data] of files) {
        await mkdir(path.dirname(path.join(tmp, name)), { recursive: true });
        await writeFile(path.join(tmp, name), data);
      }
      // The same CONFIG, with something else beside it.
      await writeFile(path.join(tmp, 'config.js'), `${RELEASED_CONFIG}export const EXTRA = 'https://example.com/';\n`);
      const { problems } = await checkRelease(tmp);
      assert.deepEqual(problems, ['config.js: not the released file, to the byte']);
      await writeFile(path.join(tmp, 'config.js'), RELEASED_CONFIG.replace('});\n', '});'));
      assert.deepEqual((await checkRelease(tmp)).problems, ['config.js: not the released file, to the byte'], 'one byte off');
      await writeFile(path.join(tmp, 'config.js'), RELEASED_CONFIG);
      assert.deepEqual((await checkRelease(tmp)).problems, []);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('opens only the PO, receipt and USERS functions of Talentia, and of USERS only its page and list (1.66)', async () => {
    const { files } = await checkRelease(EXTENSION);
    assert.deepEqual(talentiaFunctionProblems(files), []);
    const client = files.get('lib/talentia/client.js').toString('utf8');
    const changed = (name, text) => talentiaFunctionProblems(new Map([...files, [name, Buffer.from(text)]]));
    assert.deepEqual(changed('lib/talentia/client.js', client.replace("'ENRDE', 'USERS'", "'ENRDE', 'USERS', 'PROFILE'")),
      ['lib/talentia/client.js: opens other Talentia functions than ENGDE, ENRDE, USERS']);
    assert.deepEqual(changed('lib/talentia/client.js', client.replace('    if (!OPENABLE_FUNCTIONS.includes(functionCode)) throw', '    if (false) throw')),
      ['lib/talentia/client.js: opens other Talentia functions than ENGDE, ENRDE, USERS']);
    assert.deepEqual(changed('lib/other.js', "http.request('/talentiafinance/dashboardFunction.action', { query: { function: 'USERS' } });"), ['lib/other.js: opens a Talentia function itself']);
    for (const read of ["'/talentiafinance/services/private/api/users/actions'", "`dashboard/user.action?action=view&user=${id}`", "'/services/private/api/profiles/listview'"]) {
      assert.deepEqual(changed('lib/other.js', `export const x = ${read};`), ["lib/other.js: reads Talentia's administration beyond USERS' list"], read);
    }
    assert.deepEqual(changed('lib/demo/talentia.js', "const x = 'dashboardFunction.action?function=PROFILE';"), [], 'the demo\'s copy of Talentia answers, opening nothing');
    // Refused before any request.
    const asked = [];
    const talentia = new TalentiaClient({ baseUrl: 'https://talentia.example', fetchImpl: async (url) => { asked.push(url); throw new Error('no request expected'); } });
    for (const code of ['PROFILE', 'CGPPG', 'users', '']) await assert.rejects(talentia.openFunction(code), /does not open/);
    assert.deepEqual(asked, []);
  });

  it('makes the same archive from the same files, which gives them back as they are', () => {
    const files = new Map([['a.js', Buffer.from('export const a = 1;\n'.repeat(20))], ['icons/b.png', Buffer.from([137, 80, 78, 71, 0, 1])]]);
    const archive = zip(files);
    assert.ok(archive.equals(zip(files)), 'byte for byte');
    assert.deepEqual([...unzip(archive)].map(([name, data]) => [name, data.toString('hex')]), [...files].map(([name, data]) => [name, data.toString('hex')]));
    const damaged = Buffer.from(archive);
    damaged[40] ^= 0xff;
    assert.throws(() => unzip(damaged), /damaged/);
  });
});
