// The settings kept up to date from their links (lib/org-refresh.js). The keys are made here, for the tests only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrgRefresh, linksAfter, linksOf, loadedRecord, recordFor, readContent, parseBase, LINKS_KEY, LAYERS_KEY, REFRESH_MS, RETRY_MS } from '../../../extension/lib/org-refresh.js';
import { ORG_KEY, parseOrgSettings } from '../../../extension/lib/org-config.js';
import { composeOrg, newSource } from '../../../extension/lib/org-merge.js';
import { policyOf, linkWaiting } from '../../../extension/lib/org-policy.js';
import { createKeys, readOwnerKey, sealSettings } from '../../../extension/lib/org-envelope.js';

const LINK = 'https://settings.example.test/po-boost.json';
const MOVED = 'https://new.example.test/po-boost.json';
const NOW = Date.parse('2026-12-16T09:00:00Z');
const file = (extra = {}) => ({ format: 'po-boost-organization', version: 2, revision: 1, name: 'ACME', talentia: { url: 'https://talentia.example.test', signInName: 'acme' }, ...extra });
const pair = async () => {
  const k = await createKeys();
  return { text: k.user, owner: (await readOwnerKey(k.owner)).key };
};
const [A, B] = await Promise.all([pair(), pair()]);
const seal = (settings, ...keys) => sealSettings(JSON.stringify(settings), keys.map((k) => k.owner));

function linkOnly(settings = file(), more = []) {
  const layers = [{ source: newSource('link', { label: 'settings.example.test', url: LINK, at: '2026-12-01T00:00:00Z' }), raw: parseBase(settings).raw }, ...more];
  return { [ORG_KEY]: composeOrg(layers).settings, [LAYERS_KEY]: layers };
}

// A browser with these settings stored, sites that answer `files` ({ url: text or status }) and the sites it may reach.
function browser(stored, files, { sites = ['https://settings.example.test/*', 'https://new.example.test/*'], links = null, version = '1.96.0', policy = null } = {}) {
  const data = structuredClone({ ...stored, ...(links ? { [LINKS_KEY]: { version, nextAt: 0, links } } : {}) });
  const b = {
    data, files, now: NOW, asked: [], writes: [],
    area: {
      get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))),
      set: async (v) => { b.writes.push(Object.keys(v)); Object.assign(data, structuredClone(v)); },
    },
    make: (v = version) => createOrgRefresh({
      area: b.area, managed: { get: async () => { if (!policy) throw new Error('no policy'); return policy; } }, version: v, now: () => b.now, locks: null, permissions: { contains: async ({ origins }) => origins.every((o) => sites.includes(o)) },
      fetch: async (url, options) => {
        b.asked.push(url);
        assert.equal(options.redirect, 'manual');
        const f = b.files[url];
        if (f == null) throw new TypeError('no network');
        await b.onFetch?.();
        return typeof f === 'number' ? new Response('', { status: f }) : new Response(typeof f === 'string' ? f : JSON.stringify(f));
      },
    }),
    record: (url = LINK) => data[LINKS_KEY].links[url],
    name: () => data[ORG_KEY].name,
  };
  return b;
}
const RECORD = (more = {}) => ({ keys: [], signed: false, loadedAt: '2026-12-01T00:00:00Z', checkedAt: '', problem: null, need: '', move: '', ...more });

test('is due every 6 hours and after an update of PO Boost, sooner after a network failure', async () => {
  const b = browser(linkOnly(), { [LINK]: file({ revision: 2, name: 'ACME 2' }) });
  const refresh = b.make();
  assert.equal((await refresh.run()).applied, true);
  assert.equal(b.name(), 'ACME 2');
  assert.equal(b.record().loadedAt, '2026-12-16T09:00:00.000Z');
  assert.equal(await refresh.nextAt(), NOW + REFRESH_MS);
  assert.equal((await refresh.run()).skipped, true);
  assert.equal((await b.make('1.97.0').run()).skipped, undefined);
  b.now += REFRESH_MS;
  b.files = {};
  assert.equal((await b.make('1.97.0').run()).applied, false);
  assert.equal(b.data[LINKS_KEY].nextAt, b.now + RETRY_MS);
  assert.deepEqual([b.record().problem.key, b.record().loadedAt.slice(0, 13), b.name()], ['org.err.fetchNet', '2026-12-16T09', 'ACME 2']);
});

test('the same settings are not written again; only the load is dated', async () => {
  const b = browser(linkOnly(), { [LINK]: file() });
  await b.make().run();
  assert.deepEqual(b.writes, [[LINKS_KEY]]);
  assert.equal(b.record().loadedAt, '2026-12-16T09:00:00.000Z');
});

test('replaces the layer read from the link only: what the user added on top stays', async () => {
  const mine = { source: newSource('file', { label: 'mine.json', role: 'added' }), raw: { format: 'po-boost-organization', version: 2, receipts: { validationDay: 9 } } };
  const b = browser(linkOnly(file(), [mine]), { [LINK]: file({ revision: 2, receipts: { validationDay: 3, yearEndDay: 10 } }) });
  await b.make().run();
  assert.equal(b.data[ORG_KEY].receipts.validationDay, 9);
  assert.equal(b.data[ORG_KEY].receipts.yearEndDay, 10);
  assert.deepEqual(b.data[LAYERS_KEY][1].raw, mine.raw);
});

test('a change of the sites used, or of what is shared, waits for the user; the review then has it', async () => {
  const service = { id: 'acme-app', name: { en: 'ACME app' }, origin: 'https://app.example.test', manifest: '/po-boost.json', channel: 'companion/1', auth: 'session', features: {}, scope: { companies: ['999001'] } };
  for (const change of [{ talentia: { url: 'https://other.example.test', signInName: 'acme' } }, { services: [service] }]) {
    const b = browser(linkOnly(), { [LINK]: file({ revision: 2, name: 'ACME 2', ...change }) });
    const refresh = b.make();
    assert.equal((await refresh.run()).applied, false);
    assert.deepEqual([b.record().need, b.name(), b.record().loadedAt], ['confirm', 'ACME', '']);
    const { settings, records } = await refresh.preview();
    assert.equal(settings.name, 'ACME 2');
    assert.equal(records[LINK].need, '');
    assert.equal(b.name(), 'ACME');
  }
});

test('a signed file is never followed by an unsigned one, nor any file by an older one', async () => {
  const b = browser(linkOnly(file({ revision: 5 })), { [LINK]: file({ revision: 6, name: 'Someone else' }) }, { links: { [LINK]: RECORD({ keys: [A.text], signed: true }) } });
  await b.make().run({ force: true });
  assert.deepEqual([b.record().problem.key, b.name()], ['org.err.unsigned', 'ACME']);
  b.files[LINK] = await seal(file({ revision: 4, name: 'Old' }), A);
  await b.make().run({ force: true });
  assert.deepEqual([b.record().problem.key, b.record().problem.params, b.name()], ['org.err.older', { current: 5, revision: 4 }, 'ACME']);
  b.files[LINK] = await seal(file({ name: 'No revision', revision: undefined }), A);
  await b.make().run({ force: true });
  assert.equal(b.record().problem.key, 'org.err.older');
});

test('a planned key change needs nothing from the user; one cut off without it asks for the key, tried before it is kept', async () => {
  const b = browser(linkOnly(), { [LINK]: await seal(file({ revision: 2, updates: { nextKey: B.text } }), A) }, { links: { [LINK]: RECORD({ keys: [A.text], signed: true }) } });
  await b.make().run({ force: true });
  assert.deepEqual(b.record().keys, [A.text, B.text]);
  // Settings without the next key any more: it is still known.
  b.files[LINK] = await seal(file({ revision: 3 }), A, B);
  await b.make().run({ force: true });
  assert.deepEqual(b.record().keys, [A.text, B.text]);
  b.files[LINK] = await seal(file({ revision: 4, name: 'ACME 4' }), B);
  await b.make().run({ force: true });
  assert.deepEqual([b.record().keys, b.name(), b.record().need], [[B.text], 'ACME 4', '']);

  const C = await pair();
  b.files[LINK] = await seal(file({ revision: 5, name: 'ACME 5' }), C);
  await b.make().run({ force: true });
  assert.deepEqual([b.record().need, b.name(), b.record().keys], ['key', 'ACME 4', [B.text]]);
  await b.make().run({ force: true, key: { url: LINK, text: A.text } });
  assert.deepEqual([b.record().need, b.record().keys], ['key', [B.text]]);
  await b.make().run({ force: true, key: { url: LINK, text: C.text } });
  assert.deepEqual([b.record().need, b.name(), b.record().keys], ['', 'ACME 5', [C.text]]);
});

test('a key given in a file nobody signed is not kept', async () => {
  const b = browser(linkOnly(), { [LINK]: file({ updates: { nextKey: B.text } }) });
  await b.make().run();
  assert.deepEqual(b.record().keys, []);
});

test('the new link is used once it was read, the user having agreed to its site, and the browser too', async () => {
  const files = { [LINK]: file({ revision: 2, name: 'ACME 2', updates: { link: MOVED } }), [MOVED]: 404 };
  const b = browser(linkOnly(), files);
  await b.make().run({ force: true, moves: [MOVED] });
  assert.deepEqual([b.name(), b.record().move, b.data[ORG_KEY].sources[0].url], ['ACME 2', MOVED, LINK]);
  // The old link gone, the new one there: found through what the settings said before.
  Object.assign(b.files, { [LINK]: 404, [MOVED]: file({ revision: 3, name: 'ACME 3', updates: { link: LINK } }) });
  await b.make().run({ force: true, moves: [MOVED] });
  assert.deepEqual([b.name(), b.data[ORG_KEY].sources[0].url, Object.keys(b.data[LINKS_KEY].links)], ['ACME 3', MOVED, [MOVED]]);
  assert.equal(b.data[LINKS_KEY].left, true, 'the old site is to be let go');

  const c = browser(linkOnly(), { [LINK]: file({ revision: 2, updates: { link: MOVED } }), [MOVED]: file({ revision: 3 }) }, { sites: ['https://settings.example.test/*'] });
  await c.make().run({ moves: [MOVED] });
  assert.deepEqual([c.record().need, c.record().problem.params, c.data[ORG_KEY].revision], ['site', { host: 'new.example.test' }, 2]);
});

test('a new link on another site waits for the user, though PO Boost may read that site already; on the same one it does not (1.98)', async () => {
  const there = file({ revision: 3, name: 'ACME 3' });
  const b = browser(linkOnly(), { [LINK]: file({ revision: 2, name: 'ACME 2', updates: { link: MOVED } }), [MOVED]: there });
  await b.make().run({ force: true });
  assert.deepEqual(b.asked, [LINK], 'nothing asked there');
  assert.deepEqual([b.name(), b.record().need, b.record().problem, b.record().move], ['ACME 2', 'site', { key: 'org.err.newSite', params: { host: 'new.example.test' } }, MOVED]);
  // The present link gone: still not without the user.
  b.files[LINK] = 404;
  await b.make().run({ force: true });
  assert.deepEqual([b.asked.includes(MOVED), b.record().need, b.data[ORG_KEY].sources[0].url], [false, 'site', LINK]);
  // Agreed to one site, not to the next.
  const far = 'https://far.example.test/po-boost.json';
  b.files[MOVED] = { ...there, updates: { link: far } };
  await b.make().run({ force: true, moves: [MOVED] });
  assert.deepEqual([b.name(), b.record(MOVED).need, b.record(MOVED).move, b.asked.includes(far)], ['ACME 3', 'site', far, false]);

  const near = 'https://settings.example.test/v2.json';
  const c = browser(linkOnly(), { [LINK]: file({ revision: 2, updates: { link: near } }), [near]: there });
  await c.make().run();
  assert.deepEqual([c.name(), c.record(near).need, c.data[ORG_KEY].sources[0].url], ['ACME 3', '', near]);
});

test('settings changed without a higher revision wait for the user; a newer PO Boost that reads more of the same file does not (1.98)', async () => {
  const at = file({ revision: 17, receipts: { validationDay: 3 } });
  const signed = { keys: [A.text], signed: true };
  const run = async (was, now, { by = '1.98.0', links = signed } = {}) => {
    const b = browser(linkOnly(was), { [LINK]: links.signed ? await seal(now, A) : now }, { version: '1.98.0', links: { [LINK]: RECORD({ ...links, by }) } });
    const { applied } = await b.make().run({ force: true });
    return { b, said: [applied, b.record().need, b.record().problem?.key || ''] };
  };
  const waits = [false, 'confirm', 'org.err.sameRevision'];
  const { b, said } = await run(at, { ...at, name: 'Older' });
  assert.deepEqual([said, b.name()], [waits, 'ACME']);
  const seen = await b.make().preview();
  assert.deepEqual([seen.settings.name, seen.records[LINK].need], ['Older', ''], 'shown to the user');
  assert.deepEqual((await run(at, { ...at, name: 'ACME 2' }, { links: {} })).said, waits, 'a clear file too');
  assert.deepEqual((await run(at, { ...at, updates: { nextKey: B.text } })).said, [false, '', ''], 'the same settings');
  assert.deepEqual((await run(at, { ...at, revision: 18, name: 'ACME 2' })).said, [true, '', '']);
  // Saved by a version that did not know a part of the file: only that part is new.
  const { receipts, ...less } = at;
  assert.deepEqual((await run(less, at, { by: '1.97.0' })).said, [true, '', '']);
  assert.deepEqual((await run(less, at)).said, waits);
  assert.deepEqual((await run(at, less, { by: '1.97.0' })).said, waits, 'a part taken out');
  assert.deepEqual((await run(less, { ...at, name: 'Older' }, { by: '1.97.0' })).said, waits);
  // Without any revision: a signed file waits, a clear one goes on.
  const none = file({ revision: undefined });
  assert.deepEqual((await run(none, { ...none, name: 'ACME 2' })).said, waits);
  assert.deepEqual((await run(none, { ...none, name: 'ACME 2' }, { links: {} })).said, [true, '', '']);
  assert.deepEqual((await run(none, { ...none, name: 'ACME 2', revision: 1 })).said, [true, '', '']);
});

const [ONE, TWO] = ['one', 'two'].map((x) => `${LINK}?se=2027-01-01&sig=made-up-${x}`);
const withAccess = (settings = file(), url = ONE) => {
  const layers = [{ source: newSource('link', { label: 'settings.example.test', url, at: '2026-12-01T00:00:00Z' }), raw: parseBase(settings).raw }];
  return { [ORG_KEY]: composeOrg(layers).settings, [LAYERS_KEY]: layers };
};

test('a link whose access is renewed by the settings: replaced, its key kept, nothing left of the former one', async () => {
  const text = await seal(file({ revision: 2, updates: { link: TWO } }), A);
  const links = { [ONE]: RECORD({ keys: [A.text], signed: true }) };
  const b = browser(withAccess(), { [ONE]: text, [TWO]: text }, { links });
  await b.make().run({ force: true });
  assert.deepEqual([b.data[LAYERS_KEY].map((l) => l.source.url), Object.keys(b.data[LINKS_KEY].links)], [[TWO], [TWO]]);
  assert.deepEqual([b.record(TWO).keys, b.record(TWO).problem, b.record(TWO).move], [[A.text], null, '']);

  // Not open yet: nothing to say while the present one works, and tried once it no longer does.
  const c = browser(withAccess(), { [ONE]: text, [TWO]: 403 }, { links });
  await c.make().run({ force: true });
  assert.deepEqual([c.data[LAYERS_KEY][0].source.url, c.record(ONE).problem, c.record(ONE).move], [ONE, null, TWO]);
  Object.assign(c.files, { [ONE]: 403, [TWO]: text });
  await c.make().run({ force: true });
  assert.deepEqual([c.data[LAYERS_KEY][0].source.url, Object.keys(c.data[LINKS_KEY].links), c.record(TWO).problem], [TWO, [TWO], null]);

  // Both ran out: said, the settings and the key kept.
  const d = browser(withAccess(), { [ONE]: 403, [TWO]: 403 }, { links: { [ONE]: RECORD({ keys: [A.text], signed: true, move: TWO }) } });
  await d.make().run({ force: true });
  assert.deepEqual([d.name(), d.record(ONE).problem, d.record(ONE).move, d.record(ONE).keys], ['ACME', { key: 'org.err.signIn', params: { status: 403 } }, TWO, [A.text]]);
});

test('a link IT gave with a new access replaces the one that ran out, with nothing to do', async () => {
  const text = await seal(file({ revision: 2, name: 'ACME 2' }), A);
  const policy = { configurationLink: TWO };
  const b = browser(withAccess(), { [ONE]: 403, [TWO]: text }, { links: { [ONE]: RECORD({ keys: [A.text], signed: true }) }, policy });
  assert.equal(linkWaiting(b.data[ORG_KEY], policyOf(policy)), '', 'the same link');
  await b.make().run({ force: true });
  assert.deepEqual([b.name(), b.data[LAYERS_KEY][0].source.url, Object.keys(b.data[LINKS_KEY].links), b.record(TWO).keys], ['ACME 2', TWO, [TWO], [A.text]]);
  // Another file IT gives waits for the user, the settings' own next link kept.
  const other = `${LINK}?id=2`;
  const c = browser(withAccess(), { [ONE]: 403, [other]: text }, { links: { [ONE]: RECORD({ move: MOVED }) }, policy: { configurationLink: other } });
  await c.make().run({ force: true });
  assert.deepEqual([c.name(), c.asked.includes(other), c.record(ONE).move], ['ACME', false, MOVED]);
});

test('what is known of a link is found from another one to the same file', () => {
  const links = { [ONE]: RECORD({ keys: ['K'] }) };
  assert.deepEqual(recordFor(links, TWO).keys, ['K']);
  assert.equal(recordFor(links, MOVED), null);
  assert.deepEqual(loadedRecord({ raw: file(), signed: false }, { known: links[ONE] }).keys, ['K']);
});

test('a link from before 1.96 waits for its site to be allowed; settings without a link are left alone', async () => {
  const { [ORG_KEY]: org } = linkOnly();
  delete org.sources;
  org.source = { kind: 'url', label: 'settings.example.test', url: LINK, at: '2026-01-01T00:00:00Z' };
  const old = browser({ [ORG_KEY]: org }, { [LINK]: file() }, { sites: [] });
  await old.make().run();
  assert.equal(old.record().need, 'site');
  assert.deepEqual(old.asked, []);

  const typed = parseOrgSettings(file(), { source: { kind: 'manual' } }).settings;
  const b = browser({ [ORG_KEY]: typed }, {});
  assert.deepEqual([await b.make().run(), await b.make().nextAt(), b.writes], [{ none: true }, null, []]);
});

test('settings saved during the reading are not overwritten', async () => {
  const b = browser(linkOnly(), { [LINK]: file({ revision: 2 }) });
  b.onFetch = () => {
    b.onFetch = null;
    Object.assign(b.data, linkOnly(file(), [{ source: newSource('paste', { role: 'added' }), raw: { format: 'po-boost-organization', version: 2, receipts: { validationDay: 9 } } }]));
  };
  await b.make().run();
  assert.deepEqual([b.data[ORG_KEY].revision, b.data[ORG_KEY].receipts.validationDay], [2, 9]);
});

test('sealed text pasted or from disk asks for its key, and says which one opened it', async () => {
  const text = await seal(file(), A);
  assert.equal((await readContent(text)).need, 'key');
  const read = await readContent(text, { keys: [B.text, A.text] });
  assert.deepEqual([read.raw.name, read.signed, read.key], ['ACME', true, A.text]);
  assert.deepEqual(loadedRecord(read, { at: '2026-12-16T09:00:00.000Z' }).keys, [A.text]);
});

test('settings saved by the user keep the records of the links still used', () => {
  const stored = { version: '1.96.0', nextAt: 5, links: { [LINK]: RECORD({ keys: ['K'] }), 'https://gone.example.test/a.json': RECORD() } };
  const { [ORG_KEY]: org } = linkOnly();
  assert.deepEqual(Object.keys(linksAfter(stored, org, { now: 1 }).links), [LINK]);
  org.sources[0].url = MOVED;
  assert.deepEqual(linksAfter(stored, org, { renamed: [{ from: LINK, to: MOVED }] }).links[MOVED].keys, ['K']);
  assert.deepEqual(linksOf({ links: 3 }).links, {});
});

test('the key IT gave opens a file encrypted anew, with nothing to do; it is kept only once it did', async () => {
  const files = { [LINK]: await seal(file({ revision: 2, name: 'ACME 2' }), B) };
  const links = { [LINK]: RECORD({ keys: [A.text], signed: true }) };
  const without = browser(linkOnly(), files, { links });
  await without.make().run({ force: true });
  assert.deepEqual([without.record().need, without.record().keys], ['key', [A.text]]);
  const b = browser(linkOnly(), files, { links, policy: { configurationLink: LINK, configurationKey: ` ${B.text} ` } });
  await b.make().run({ force: true });
  assert.deepEqual([b.name(), b.record().need, b.record().keys, b.data[LINKS_KEY].policy], ['ACME 2', '', [B.text], LINK]);
});

test('settings from the link IT gave stay so once they moved to another link; others wait for the user', async () => {
  const policy = { configurationLink: LINK };
  const b = browser(linkOnly(), { [LINK]: file({ revision: 2, updates: { link: MOVED } }), [MOVED]: file({ revision: 3 }) }, { policy });
  await b.make().run({ force: true, moves: [MOVED] });
  await b.make().run({ force: true });
  const { [ORG_KEY]: org, [LINKS_KEY]: state } = b.data;
  assert.equal(org.sources[0].url, MOVED);
  assert.equal(linkWaiting(org, policyOf(policy), linksOf(state).policy), '');
  assert.equal(linksAfter(state, org).policy, LINK, 'kept when settings are added on top');
  // Other main settings chosen by the user, or none from that link before.
  const other = linksAfter(state, org, { policy: '' });
  assert.equal(linkWaiting(org, policyOf(policy), other.policy), LINK);
  const typed = parseOrgSettings(file(), { source: { kind: 'manual' } }).settings;
  assert.equal(linkWaiting(typed, policyOf(policy)), LINK);
  for (const [o, p] of [[null, policy], [typed, null], [typed, { configurationLink: 'http://settings.example.test/a.json' }], [{ ...typed, demo: true }, policy]]) assert.equal(linkWaiting(o, policyOf(p)), '');
  assert.deepEqual(policyOf({ configurationLink: 'not a link', configurationKey: 3 }), { given: 'not a link', link: '', key: '' });
});
