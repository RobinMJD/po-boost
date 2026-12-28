// The sites PO Boost may reach (1.64.1, extension/lib/host-access.js): only those of the organization settings in use;
// any other the browser let it reach is let go, never a development build's own addresses, never an error.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { patternOf, reconcileOrigins } from '../../../extension/lib/host-access.js';
import { MAX_SEALED_BYTES } from '../../../extension/lib/org-envelope.js';

// The links' reading (ui/org-links.js, ui/org-updates.js), which imports PO Boost's start (org.js): read without settings here.
const { readSettingsLink, letGoUnused } = await import('../../../extension/ui/org-links.js');
const { readServiceLayers } = await import('../../../extension/ui/org-updates.js');
// A site let go after a refusal is, once the answer is given.
const settled = async (reading) => { const read = await reading; await new Promise((r) => { setTimeout(r, 5); }); return read; };
const { newSource, composeOrg } = await import('../../../extension/lib/org-merge.js');

// chrome.permissions as the browser answers: `granted` the patterns allowed, `required` those of the manifest.
function fakeChrome({ granted = [], required = [], refuse = [] } = {}) {
  const origins = new Set([...required, ...granted]);
  const removed = [];
  globalThis.chrome = {
    runtime: { getManifest: () => (required.length ? { host_permissions: required } : {}) },
    permissions: {
      getAll: async () => ({ permissions: ['storage'], origins: [...origins] }),
      remove: async ({ origins: list }) => {
        if (list.some((p) => required.includes(p) || refuse.includes(p))) throw new Error('You cannot remove required permissions.');
        for (const p of list) { origins.delete(p); removed.push(p); }
        return true;
      },
    },
  };
  return { origins, removed };
}

describe('host access', () => {
  afterEach(() => { delete globalThis.chrome; });

  it('keeps the sites of the settings in use and lets go of every other one', async () => {
    const talentia = 'https://acme.finance.talentiacloud.com';
    const vdoc = 'https://vdoc-acme.fr.saas-talentia.eu';
    const { origins, removed } = fakeChrome({ granted: [patternOf(talentia), patternOf(vdoc), 'https://files.attacker.example/*', 'https://old.example.com:8443/*'] });
    assert.deepEqual(await reconcileOrigins([talentia, vdoc]), ['https://files.attacker.example/*', 'https://old.example.com:8443/*']);
    assert.deepEqual([...origins], [patternOf(talentia), patternOf(vdoc)]);
    assert.deepEqual(removed, ['https://files.attacker.example/*', 'https://old.example.com:8443/*']);
  });

  it('lets go of everything when nothing is kept (all data deleted, a setup left at first start)', async () => {
    const { origins } = fakeChrome({ granted: ['https://files.attacker.example/*', 'https://acme.finance.talentiacloud.com/*'] });
    await reconcileOrigins([]);
    assert.deepEqual([...origins], []);
  });

  it('leaves a development build\'s required and http addresses, and a wildcard the user allowed, alone', async () => {
    const required = ['http://127.0.0.1/*', 'http://127.0.0.1:8787/*', 'https://mock.example.com/*'];
    const { origins, removed } = fakeChrome({ required, granted: ['https://*/*', 'https://*.example.org/*', 'https://stale.example.net/*'] });
    assert.deepEqual(await reconcileOrigins(['http://127.0.0.1:8787']), ['https://stale.example.net/*']);
    assert.deepEqual(removed, ['https://stale.example.net/*']);
    assert.ok(required.every((p) => origins.has(p)) && origins.has('https://*/*') && origins.has('https://*.example.org/*'));
  });

  it('never asks for a wildcard, and keeps no wildcard as the settings in use (1.64.4)', async () => {
    assert.equal(patternOf('https://acme.finance.talentiacloud.com'), 'https://acme.finance.talentiacloud.com/*');
    for (const bad of ['https://*', 'https://*.talentiacloud.com', '*', null]) assert.throws(() => patternOf(bad), TypeError, String(bad));
    const { origins } = fakeChrome({ granted: ['https://a.example.com/*', 'https://b.example.com/*'] });
    assert.deepEqual(await reconcileOrigins(['https://*.example.com', 'https://a.example.com']), ['https://b.example.com/*'], 'the others still let go');
    assert.deepEqual([...origins], ['https://a.example.com/*']);
  });

  it('never throws: one site the browser keeps does not keep the others, and no permissions API at all', async () => {
    const { origins } = fakeChrome({ granted: ['https://a.example.com/*', 'https://b.example.com/*'], refuse: ['https://a.example.com/*'] });
    assert.deepEqual(await reconcileOrigins([]), ['https://b.example.com/*']);
    assert.deepEqual([...origins], ['https://a.example.com/*']);
    globalThis.chrome.permissions.getAll = async () => { throw new Error('unavailable'); };
    assert.deepEqual(await reconcileOrigins([]), []);
    delete globalThis.chrome;
    assert.deepEqual(await reconcileOrigins(['https://a.example.com']), []);
  });
});

// A settings link (1.64.4): never a page of Talentia's or VDoc's applications, never past a redirect, the site let go
// once read unless the settings in use, read, or saved meanwhile by another tab name it.
describe('host access: a settings link', () => {
  const LINK = 'https://intranet.example.com/finance/po-boost.json';
  const SITE = 'https://intranet.example.com';
  const file = (talentia = 'https://acme.finance.talentiacloud.com') => JSON.stringify({ talentia: { url: talentia, signInName: 'acme' } });
  let calls;
  const realFetch = globalThis.fetch;

  // The browser: `answer(url, init)` the response, `saved` the settings stored by any tab.
  function fakeBrowser({ answer, saved = null, grant = true } = {}) {
    calls = { requested: [], removed: [], fetched: [] };
    globalThis.chrome = {
      permissions: {
        contains: async ({ origins }) => origins.every((o) => calls.requested.includes(o)),
        getAll: async () => ({ origins: calls.requested.filter((o) => !calls.removed.includes(o)) }),
        request: async ({ origins }) => { calls.requested.push(...origins); return grant; },
        remove: async ({ origins }) => { calls.removed.push(...origins); return true; },
      },
      storage: { local: { get: async () => (saved ? { orgSettings: saved } : {}) } },
    };
    globalThis.fetch = async (url, init) => { calls.fetched.push([url, init]); return answer(url, init); };
  }
  const ok = (text, url = LINK) => ({ type: 'basic', ok: true, status: 200, redirected: false, url, headers: new Headers(), text: async () => text });

  afterEach(() => {
    delete globalThis.chrome;
    globalThis.fetch = realFetch;
  });

  it('refuses a page of Talentia or VDoc on any site, or a wildcard, before asking for anything', async () => {
    fakeBrowser({ answer: () => ok(file()) });
    for (const raw of ['https://acme.finance.talentiacloud.com/talentiafinance/x?cancel=1', 'https://intranet.example.com/VDoc/x', 'https://intranet.example.com/%74alentiaAdmin/']) {
      assert.deepEqual((await settled(readSettingsLink(raw))).problems.map((p) => p.key), ['org.err.urlApp'], raw);
    }
    assert.deepEqual((await settled(readSettingsLink('https://*.example.com/s.json'))).problems.map((p) => p.key), ['org.err.url']);
    assert.deepEqual(calls, { requested: [], removed: [], fetched: [] });
  });

  it('never follows a redirect, says so, and lets the site go', async () => {
    fakeBrowser({ answer: () => ({ type: 'opaqueredirect', ok: false, status: 0, redirected: false, url: LINK, headers: new Headers(), text: async () => '' }) });
    assert.deepEqual((await settled(readSettingsLink(LINK))).problems.map((p) => p.key), ['org.err.urlRedirect']);
    assert.equal(calls.fetched[0][1].redirect, 'manual');
    assert.equal(calls.fetched[0][1].credentials, 'include', 'an intranet page, with the user\'s session there');
    assert.deepEqual([calls.requested, calls.removed], [[`${SITE}/*`], [`${SITE}/*`]]);
    // Whatever the browser did: an answer from elsewhere is not the file's.
    fakeBrowser({ answer: () => ok(file(), 'https://acme.finance.talentiacloud.com/talentiafinance/x') });
    assert.deepEqual((await settled(readSettingsLink(LINK))).problems.map((p) => p.key), ['org.err.urlRedirect']);
    fakeBrowser({ answer: () => ({ ...ok(file()), redirected: true }) });
    assert.deepEqual((await settled(readSettingsLink(LINK))).problems.map((p) => p.key), ['org.err.urlRedirect']);
  });

  it('reads no more of an answer than settings can be, Content-Length said or not (1.81)', async () => {
    let pulled = 0;
    let cancelled = false;
    const endless = () => new Response(new ReadableStream({
      pull(c) { pulled += 64 * 1024; c.enqueue(new Uint8Array(64 * 1024).fill(32)); },
      cancel() { cancelled = true; },
    }));
    fakeBrowser({ answer: endless });
    assert.deepEqual((await settled(readSettingsLink(LINK))).problems.map((p) => p.key), ['org.err.tooLarge']);
    assert.equal(cancelled, true, 'the rest is not read');
    assert.ok(pulled <= MAX_SEALED_BYTES + 3 * 64 * 1024, `read ${pulled} bytes`);
  });

  it('a link that needs signing in (401, 403) says to save the file and load it; other errors stay as they were (1.72)', async () => {
    for (const status of [401, 403]) {
      fakeBrowser({ answer: () => ({ type: 'basic', ok: false, status, redirected: false, url: LINK, headers: new Headers(), text: async () => '' }) });
      assert.deepEqual((await settled(readSettingsLink(LINK))).problems, [{ key: 'org.err.signIn', params: { status } }], String(status));
    }
    fakeBrowser({ answer: () => ({ type: 'basic', ok: false, status: 404, redirected: false, url: LINK, headers: new Headers(), text: async () => '' }) });
    assert.deepEqual((await settled(readSettingsLink(LINK))).problems.map((p) => p.key), ['org.err.fetch']);
  });

  it('reads the file and keeps its site until the choice is made, then only for the links and settings in use (1.96)', async () => {
    fakeBrowser({ answer: () => ok(file()) });
    const read = await settled(readSettingsLink(LINK));
    assert.equal(read.raw.talentia.url, 'https://acme.finance.talentiacloud.com');
    assert.equal(read.url, LINK);
    assert.deepEqual(calls.removed, [], 'being reviewed');
    await letGoUnused();
    assert.deepEqual(calls.removed, [`${SITE}/*`], 'not used');

    // Settings saved from this link, by another tab too: its site is what the refresh in the background needs.
    const saved = composeOrg([{ source: newSource('link', { role: 'base', url: LINK }), raw: JSON.parse(file()) }]).settings;
    fakeBrowser({ answer: () => ok(file()), saved });
    await settled(readSettingsLink(LINK));
    await letGoUnused();
    assert.deepEqual(calls.removed, []);
  });
});

describe('Check for updates and a service whose settings refresh is denied (1.93.1)', () => {
  afterEach(() => { delete globalThis.chrome; });

  it('reads nothing through the service\'s tab, keeps what it gave and says why', async () => {
    const service = { id: 'example-tracker', origin: 'https://tracker.example.com', channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow', settingsRefresh: 'deny' } };
    const layers = [
      { source: newSource('file', { role: 'base' }), raw: {} },
      { source: newSource('service', { service: service.id, url: '/po-boost/organization.json', role: 'added' }), raw: {} },
    ];
    const asked = [];
    globalThis.chrome = {
      storage: { local: { get: async (k) => ({ [k]: layers }) }, session: { get: async () => ({}) } },
      tabs: { query: async () => { asked.push('tabs'); return []; }, get: async () => null },
      permissions: { contains: async () => true, request: async () => true, remove: async () => true },
    };
    const read = await readServiceLayers({ services: [service] }, layers);
    assert.deepEqual(read.layers, layers);
    assert.deepEqual(read.failures.map((f) => f.problems.map((p) => p.key)), [['org.refreshOff']]);
    assert.deepEqual(asked, []);
  });
});
