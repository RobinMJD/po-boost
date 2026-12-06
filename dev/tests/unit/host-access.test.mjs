// The sites PO Boost may reach (1.64.1, extension/lib/host-access.js): only those of the organization settings in use;
// any other the browser let it reach is let go, never a development build's own addresses, never an error.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { patternOf, reconcileOrigins } from '../../../extension/lib/host-access.js';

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
