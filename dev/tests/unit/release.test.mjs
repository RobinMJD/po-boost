// dev/scripts/package.mjs: the release archive and the checks it passes first.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkRelease, zip, unzip, netRuleProblems, EXTENSION, CHANGELOG, EXAMPLE_ORG, RELEASED_CONFIG } from '../../scripts/package.mjs';
import { headerRules } from '../../../extension/lib/net-rules.js';
import { CONFIG } from '../../../extension/config.js';
import { buildDevExtension } from '../../scripts/build-dev.mjs';

describe('release', () => {
  it('extension/ passes every release check: no organization built in, access asked for at setup', async () => {
    const { files, version, problems } = await checkRelease(EXTENSION, { changelog: await readFile(CHANGELOG, 'utf8') });
    assert.deepEqual(problems, []);
    for (const name of ['THIRD_PARTY_NOTICES.txt', 'manifest.json', 'boot.js', 'org.js', '_locales/en_US/messages.json', '_locales/fr/messages.json']) assert.ok(files.has(name), name);
    assert.deepEqual({ ...CONFIG }, { environment: 'production', org: null });
    const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
    assert.deepEqual([manifest.host_permissions, manifest.optional_host_permissions], [undefined, ['https://*/*']]);
    // unlimitedStorage (1.64.1): what PO Boost keeps is not cut at the browser's 10 MB.
    assert.deepEqual(manifest.permissions, ['storage', 'unlimitedStorage', 'declarativeNetRequestWithHostAccess', 'cookies', 'tabGroups']);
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
    const [finance, vdoc, ...more] = headerRules(EXAMPLE_ORG, id);
    assert.deepEqual(more, []);
    assert.deepEqual(finance.condition, { initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], regexFilter: '^https://example\\.finance\\.talentiacloud\\.com/(talentiafinance|talentiaAdmin)/' });
    assert.deepEqual(vdoc.condition, { initiatorDomains: [id], resourceTypes: ['xmlhttprequest'], urlFilter: '|https://vdoc-example.fr.saas-talentia.eu/vdoc/', requestMethods: ['get'] });
    assert.deepEqual(finance.action.requestHeaders.map((x) => [x.header, x.value]), [['Origin', 'https://example.finance.talentiacloud.com'], ['Referer', 'https://example.finance.talentiacloud.com/talentiafinance/']]);
    assert.deepEqual(vdoc.action.requestHeaders.map((x) => [x.header, x.value]), [['Origin', 'https://vdoc-example.fr.saas-talentia.eu'], ['Referer', EXAMPLE_ORG.vdocOrdersUrl]]);
    assert.throws(() => headerRules(EXAMPLE_ORG, '*'), /not an extension id/);
    const background = await readFile(path.join(EXTENSION, 'background.js'), 'utf8');
    const module = { headerRules };
    assert.deepEqual(netRuleProblems(background, module, EXAMPLE_ORG), []);
    const widened = (change) => ({ headerRules: (c, x) => headerRules(c, x).map((r, i) => (i ? r : change(r))) });
    const problems = (m, bg = background) => netRuleProblems(bg, m, EXAMPLE_ORG);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, initiatorDomains: undefined } })))[0], /not only PO Boost's own XHR/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, resourceTypes: ['xmlhttprequest', 'main_frame'] } })))[0], /not only PO Boost's own XHR/);
    assert.match(problems(widened((r) => ({ ...r, condition: { initiatorDomains: r.condition.initiatorDomains, resourceTypes: ['xmlhttprequest'], urlFilter: '|https://' } })))[0], /not limited to the organization's servers/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, regexFilter: '^https://example\\.finance\\.talentiacloud\\.com\\.evil\\.example/' } })))[0], /not limited to the organization's servers/);
    assert.match(problems(widened((r) => ({ ...r, action: { ...r.action, requestHeaders: [...r.action.requestHeaders, { header: 'Cookie', operation: 'set', value: 'x' }] } })))[0], /more than Origin and Referer/);
    assert.match(problems(widened((r) => ({ ...r, condition: { ...r.condition, excludedInitiatorDomains: ['x'] } })))[0], /excludedInitiatorDomains is not expected/);
    assert.match(problems(module, `${background}\nchrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ action: { type: 'modifyHeaders' } }] });`)[0], /not only from lib\/net-rules\.js/);
    assert.match(problems(module, background.replace(/const addRules = org && !org\.demo/, 'const addRules = org'))[0], /not only from lib\/net-rules\.js/, 'never for the demo');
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
        ...manifest, options_page: 'app.html', commands: {}, host_permissions: ['https://*/*'], optional_host_permissions: ['https://*/*', 'http://*/*'],
        permissions: manifest.permissions.filter((p) => p !== 'unlimitedStorage').concat('downloads'),
      }));
      await rm(path.join(tmp, 'org.js'));
      // The store lists PO Boost in the languages of _locales (1.64.3): each one complete, its description within 132 characters.
      await rm(path.join(tmp, '_locales/fr'), { recursive: true });
      const english = JSON.parse(files.get('_locales/en_US/messages.json').toString('utf8'));
      await writeFile(path.join(tmp, '_locales/en_US/messages.json'), JSON.stringify({ description: { message: 'x'.repeat(133) } }));
      const { problems } = await checkRelease(tmp);
      assert.ok(english.description.message.length <= 132);
      for (const expected of ['manifest.json: options_page is not expected', 'manifest.json: commands is not expected', 'manifest.json: host_permissions is not expected',
        '_locales/fr/messages.json: missing', '_locales/en_US/messages.json: no actionTitle', '_locales/en_US/messages.json: description over 132 characters',
        'manifest.json: optional host permissions are not https://*/*', 'org.js: missing',
        'manifest.json: permissions are not storage, unlimitedStorage, declarativeNetRequestWithHostAccess, cookies, tabGroups']) {
        assert.ok(problems.includes(expected), `${expected} in ${JSON.stringify(problems)}`);
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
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
