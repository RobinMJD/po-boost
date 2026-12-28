// Access to the organization's settings in a backup (lib/backup-access.js). The keys are made here, for the tests only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newRecoveryCode, readRecoveryCode, sealAccess, openAccess, accessProblem, collectAccess, planAccess, CODE_CHARS } from '../../../extension/lib/backup-access.js';
import { LINKS_KEY, LAYERS_KEY, parseBase } from '../../../extension/lib/org-refresh.js';
import { ORG_KEY, demoOrgSettings } from '../../../extension/lib/org-config.js';
import { composeOrg, newSource } from '../../../extension/lib/org-merge.js';
import { createKeys } from '../../../extension/lib/org-envelope.js';

const LINK = 'https://settings.example.test/po-boost.json?sig=OLD-TOKEN';
const RENEWED = 'https://settings.example.test/po-boost.json?sig=NEW-TOKEN';
const ADDED = 'https://team.example.test/more.json';
const AT = '2026-12-01T00:00:00.000Z';
const [KEY, NEXT] = await Promise.all([createKeys(), createKeys()]).then((l) => l.map((k) => k.user.replace(/[^A-Za-z0-9]/g, '').toUpperCase()));

const file = (extra = {}) => ({ format: 'po-boost-organization', version: 2, revision: 3, name: 'ACME', talentia: { url: 'https://talentia.example.test', signInName: 'acme' }, ...extra });
const base = (extra, url = LINK) => ({ source: newSource('link', { label: 'settings.example.test', url, at: AT }), raw: parseBase(file(extra)).raw });
const more = (raw = {}) => ({ source: { ...newSource('link', { label: 'team.example.test', url: ADDED, at: AT, role: 'added' }), id: 'add-1', role: 'added' }, raw: { format: 'po-boost-organization', version: 2, receipts: { yearEndDay: 9 }, ...raw } });
const record = (extra = {}) => ({ keys: [KEY], signed: true, loadedAt: AT, checkedAt: AT, problem: null, need: '', move: '', ...extra });
const browser = (layers, links = {}, extra = {}) => ({ [ORG_KEY]: composeOrg(layers).settings, [LAYERS_KEY]: layers, [LINKS_KEY]: { version: '1.96.0', nextAt: 5, links, ...extra } });

test('a recovery code: 135 random bits in readable groups, forgiving about how it is typed', () => {
  const codes = Array.from({ length: 200 }, newRecoveryCode);
  assert.equal(new Set(codes).size, 200);
  for (const code of codes) {
    assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
    const plain = code.replaceAll('-', '');
    assert.equal(plain.length, CODE_CHARS);
    assert.deepEqual(readRecoveryCode(code), { code: plain });
    assert.deepEqual(readRecoveryCode(` ${code.toLowerCase().replaceAll('-', ' \u2013 ').replaceAll('0', 'o').replaceAll('1', 'l')}\n`), { code: plain });
  }
  assert.deepEqual([readRecoveryCode(''), readRecoveryCode(' - '), readRecoveryCode(codes[0].slice(1))].map((r) => r.problem), ['empty', 'empty', 'length']);
});

test('a wrong character or two swapped ones are always caught', () => {
  const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const code = newRecoveryCode().replaceAll('-', '');
  for (let i = 0; i < code.length; i += 1) {
    for (const c of letters) if (c !== code[i]) assert.equal(readRecoveryCode(code.slice(0, i) + c + code.slice(i + 1)).problem, 'typing');
    for (let j = i + 1; j < code.length; j += 1) {
      if (code[i] === code[j]) continue;
      const list = [...code];
      [list[i], list[j]] = [list[j], list[i]];
      assert.equal(readRecoveryCode(list.join('')).problem, 'typing', `${i} and ${j}`);
    }
  }
});

test('opens with its own code only; a changed section never opens, and nothing is readable in it', async () => {
  const access = collectAccess(browser([base()], { [LINK]: record() }));
  const { section, code } = await sealAccess(access);
  const other = await sealAccess(access);
  assert.notEqual(section.salt, other.section.salt);
  assert.deepEqual((await openAccess(section, code.toLowerCase())).access, access);
  const text = JSON.stringify(section);
  for (const secret of [KEY, 'TOKEN', 'example.test', code, code.replaceAll('-', '')]) assert.ok(!text.includes(secret));
  assert.deepEqual(await openAccess(section, other.code), { problem: 'code' });
  assert.deepEqual(await openAccess(section, code.slice(5)), { problem: 'length' });
  const flip = (s) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
  for (const field of ['data', 'salt', 'iv']) assert.deepEqual(await openAccess({ ...section, [field]: flip(section[field]) }, code), { problem: 'code' });
  assert.equal(accessProblem({ ...section, v: 2, kdf: 'x' }), 'newer');
  for (const bad of [null, [], {}, { ...section, v: 0 }, { ...section, cipher: 'AES-128-GCM' }, { ...section, iv: 'AA' }, { ...section, data: '%' }]) assert.equal(accessProblem(bad), 'damaged');
});

test('what goes in: links, keys and layers; nothing for the demo or no settings', () => {
  const got = collectAccess(browser([base(), more()], { [LINK]: record({ keys: [KEY, NEXT], problem: { key: 'org.err.signIn', params: {} } }), 'https://left.example.test/x.json': record() }));
  assert.deepEqual(got.layers.map((l) => [l.source.id, l.source.url]), [['base', LINK], ['add-1', ADDED]]);
  assert.deepEqual(got.links, [{ url: LINK, keys: [KEY, NEXT], signed: true, loadedAt: AT }]);
  assert.equal(collectAccess({}), null);
  assert.equal(collectAccess({ [ORG_KEY]: demoOrgSettings() }), null);
});

test('what a company policy gives stays out, its key too', () => {
  const policy = { given: LINK, link: LINK, key: KEY };
  assert.equal(collectAccess(browser([base()], { [LINK]: record() }, { policy: LINK }), { policy }), null);
  // Moved to a new link by the settings themselves: still the policy's.
  const moved = 'https://new.example.test/po-boost.json';
  assert.equal(collectAccess(browser([base({}, moved)], { [moved]: record() }, { policy: LINK }), { policy }), null);
  const got = collectAccess(browser([base(), more()], { [LINK]: record(), [ADDED]: record({ keys: [KEY, NEXT] }) }, { policy: LINK }), { policy });
  assert.deepEqual([got.layers.map((l) => l.source.url), got.links.map((l) => [l.url, l.keys])], [[ADDED], [[ADDED, [NEXT]]]]);
});

test('a new computer gets the same settings, layers, links and keys', async () => {
  const from = browser([base(), more()], { [LINK]: record(), [ADDED]: record({ keys: [NEXT], signed: false }) });
  const got = await planAccess(collectAccess(from), {});
  assert.equal(got.state, 'use');
  assert.deepEqual(got.settings, from[ORG_KEY]);
  assert.deepEqual(got.layers, from[LAYERS_KEY]);
  assert.deepEqual(Object.entries(got.records).map(([url, r]) => [url, r.keys, r.signed, r.loadedAt]), [[LINK, [KEY], true, AT], [ADDED, [NEXT], false, AT]]);
  assert.equal((await planAccess(collectAccess(from), from)).state, 'same');
  assert.equal((await planAccess(collectAccess(from), { [ORG_KEY]: demoOrgSettings() })).state, 'use');
});

test('newer settings in use are kept, and a link and key that work here are not replaced by older ones', async () => {
  const old = collectAccess(browser([base()], { [LINK]: record() }));
  assert.equal((await planAccess(old, browser([base({ revision: 4 })], { [LINK]: record() }))).state, 'older');
  assert.equal((await planAccess(old, browser([base({ revision: 4 }, 'https://other.example.test/x.json')]))).state, 'older');
  const elsewhere = browser([{ source: newSource('file', { label: 'x.json', at: AT }), raw: parseBase(file({ revision: 9, talentia: { url: 'https://other-talentia.example.test', signInName: 'x' } })).raw }]);
  assert.equal((await planAccess(old, elsewhere)).state, 'use');
  // The same file, whose access was renewed here since.
  const here = browser([base({ revision: 2 }, RENEWED)], { [RENEWED]: record({ keys: [NEXT] }) });
  const got = await planAccess(old, here);
  assert.deepEqual([got.state, got.layers[0].source.url, got.records[RENEWED].keys], ['use', RENEWED, [NEXT, KEY]]);
  // Expired here, renewed in the backup: the backup's.
  const expired = browser([base()], { [LINK]: record({ problem: { key: 'org.err.signIn', params: {} } }) });
  const renewed = await planAccess(collectAccess(browser([base({}, RENEWED)], { [RENEWED]: record({ keys: [NEXT] }) })), expired);
  assert.deepEqual([renewed.state, renewed.layers[0].source.url, renewed.records[RENEWED].keys], ['use', RENEWED, [NEXT, KEY]]);
  // An added part that is newer here.
  const part = await planAccess(collectAccess(browser([base(), more({ revision: 1 })])), browser([base({ revision: 2 }), more({ revision: 5, receipts: { yearEndDay: 12 } })]));
  assert.equal(part.settings.receipts.yearEndDay, 12);
});

test('a company policy wins: only what the user added on top is put back', async () => {
  const policy = { given: LINK, link: LINK, key: KEY };
  const from = collectAccess(browser([base({ name: 'Backup' }), more()], { [LINK]: record() }));
  const got = await planAccess(from, browser([base({ name: 'Policy' })], { [LINK]: record() }, { policy: LINK }), { policy });
  assert.deepEqual([got.state, got.settings.name, got.settings.receipts.yearEndDay], ['use', 'Policy', 9]);
  assert.equal((await planAccess(from, {}, { policy })).state, 'policy');
  assert.equal((await planAccess(collectAccess(browser([base()])), {}, { policy })).state, 'policy');
});

test('nothing in it is trusted: every layer, link and key is checked', async () => {
  const good = collectAccess(browser([base()], { [LINK]: record() }));
  const bad = [
    null, {}, { layers: [] }, { layers: [{ source: good.layers[0].source, raw: { talentia: { url: 'http://x' } } }] },
    { layers: [{ source: { ...good.layers[0].source, url: 'http://settings.example.test/x.json' }, raw: good.layers[0].raw }] },
    { layers: [good.layers[0], good.layers[0]] }, { layers: [{ source: { ...good.layers[0].source, kind: 'demo' }, raw: good.layers[0].raw }] },
    { layers: Array(11).fill(good.layers[0]) },
  ];
  for (const access of bad) assert.equal((await planAccess(access, {})).state, 'damaged', JSON.stringify(access)?.slice(0, 80));
  const odd = await planAccess({ ...good, links: [{ ...good.links[0], keys: ['not a key', KEY, NEXT], move: 'javascript:alert(1)' }, { url: 'https://x.example.test/', keys: [KEY] }, 4] }, {});
  assert.deepEqual([odd.records[LINK].keys, odd.records[LINK].move, Object.keys(odd.records)], [[KEY], '', [LINK]]);
});
