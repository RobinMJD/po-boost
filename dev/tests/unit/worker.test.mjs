// The service worker (extension/background.js) against a fake browser whose storage answers later, as the real one does:
// what tabs of a connected service say at the same time, and what tab events cost without a service.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseOrgSettings, ORG_KEY } from '../../../extension/lib/org-config.js';
import { TABS_KEY, READY_KEY, BUSY_KEY, REQUEST_KEY } from '../../../extension/lib/service-state.js';
import { startFresh } from '../../../extension/lib/start-fresh.js';

const ORIGIN = 'https://tracker.example.com';
const ID = 'abcdefghijklmnop';
const org = parseOrgSettings({
  version: 2, revision: 1, talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' }, vdoc: null,
  services: [{
    id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: ORIGIN, manifest: '/api/po-boost/v1/manifest',
    channel: 'companion/1', auth: 'session', features: { pageHandoff: 'allow', receivePlan: 'allow', peopleNames: 'deny' }, scope: { companies: ['999001'], suppliers: ['F000001'] },
  }],
}).settings;

const later = () => new Promise((resolve) => setImmediate(resolve));
const event = () => {
  const fns = [];
  return { addListener: (fn) => fns.push(fn), fire: (...args) => fns.map((fn) => fn(...args)), fns };
};
function area(data) {
  return {
    get: async (keys) => {
      await later();
      const list = keys == null ? Object.keys(data) : [].concat(keys);
      return structuredClone(Object.fromEntries(list.filter((k) => k in data).map((k) => [k, data[k]])));
    },
    set: async (updates) => { await later(); Object.assign(data, structuredClone(updates)); },
    remove: async (keys) => { await later(); for (const k of [].concat(keys)) delete data[k]; },
    clear: async () => { await later(); for (const k of Object.keys(data)) delete data[k]; },
  };
}

let loads = 0;
// The worker started again on its own fake browser: `saved` in local storage, `registered` page scripts, open `tabs`.
async function startWorker({ saved = {}, registered = [], tabs = [], synced = {} } = {}) {
  const local = structuredClone(saved);
  const session = {};
  const calls = { query: 0, setPopup: [], badge: [], synced: 0 };
  const events = { onMessage: event(), onActivated: event(), onRemoved: event() };
  let scripts = registered;
  globalThis.chrome = {
    runtime: {
      id: ID, getURL: (path) => `chrome-extension://${ID}/${path}`, getManifest: () => ({ version: '1.100.2' }), getContexts: async () => [], sendMessage: async () => {},
      onMessage: events.onMessage, onInstalled: event(), onStartup: event(), onUpdateAvailable: event(), reload: () => {},
    },
    storage: { local: area(local), session: area(session), sync: { ...area(synced), get: async (keys) => { calls.synced += 1; return area(synced).get(keys); } }, managed: { get: async () => ({}) }, onChanged: event() },
    action: { onClicked: event(), setPopup: async (p) => { calls.setPopup.push(p); }, setTitle: async () => {}, setBadgeText: async ({ text }) => { calls.badge.push(text); }, setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {}, setIcon: async () => {} },
    tabs: {
      onUpdated: event(), onActivated: events.onActivated, onRemoved: events.onRemoved, query: async () => { calls.query += 1; return tabs; },
      get: async (id) => tabs.find((t) => t.id === id), create: async () => ({ id: 500 }), update: async () => {}, sendMessage: async () => {},
    },
    windows: { update: async () => {} },
    scripting: {
      getRegisteredContentScripts: async () => scripts,
      registerContentScripts: async (add) => { scripts = [...scripts, ...add]; },
      unregisterContentScripts: async ({ ids }) => { scripts = scripts.filter((s) => !ids.includes(s.id)); },
    },
    permissions: { contains: async () => true, onAdded: event(), onRemoved: event() },
    alarms: { get: async () => undefined, create: async () => {}, clear: async () => {}, onAlarm: event() },
    declarativeNetRequest: { updateDynamicRules: async () => {} },
    management: { getSelf: async () => ({ installType: 'normal' }) },
    i18n: { getMessage: () => 'PO Boost' },
  };
  loads += 1;
  await import(`../../../extension/background.js?worker=${loads}`);
  await settle();
  const fromTab = (tabId, msg) => new Promise((resolve) => {
    const sender = { id: ID, url: `${ORIGIN}/months`, tab: { id: tabId }, frameId: 0 };
    if (!events.onMessage.fns[0](msg, sender, resolve)) resolve(undefined);
  });
  const fromApp = (msg) => new Promise((resolve) => {
    if (!events.onMessage.fns[0](msg, { id: ID, url: `chrome-extension://${ID}/app.html` }, resolve)) resolve(undefined);
  });
  return { local, session, calls, events, fromTab, fromApp };
}
async function settle() {
  for (let i = 0; i < 100; i += 1) await later();
}
const hello = (tabId) => ({ kind: 'svc-hello', nonce: `nonce-${tabId}-abcdefgh`, url: `${ORIGIN}/months` });

describe('the worker and a service\'s tabs', () => {
  const saved = { [ORG_KEY]: org };

  it('keeps every tab that says hello at the same time, and takes one offer at a time', async () => {
    const w = await startWorker({ saved });
    await Promise.all([1, 2, 3].map((id) => w.fromTab(id, hello(id))));
    await Promise.all([1, 2, 3].map((id) => w.fromTab(id, { kind: 'svc-ready' })));
    assert.deepEqual(Object.keys(w.session[TABS_KEY]).sort(), ['1', '2', '3']);
    assert.deepEqual(Object.keys(w.session[READY_KEY]).sort(), ['1', '2', '3']);
    const offer = (tabId) => w.fromTab(tabId, { kind: 'svc-offer', nonce: hello(tabId).nonce, payload: { action: 'reviewPlan' } });
    const answers = await Promise.all([offer(1), offer(2)]);
    assert.deepEqual(answers.map((a) => a.summary || a.status).sort(), ['busy', 'opened']);
    assert.equal(w.session[BUSY_KEY].appTabId, 500);
  });

  it('does nothing on tab events without a service, and still clears the popup of one removed', async () => {
    const tabs = [{ id: 1, url: `${ORIGIN}/months` }, { id: 2, url: 'https://example.com/' }];
    const none = await startWorker({ tabs });
    none.events.onActivated.fire({ tabId: 1 });
    await settle();
    assert.deepEqual([none.calls.query, none.calls.setPopup.length], [0, 0]);
    // The page script of a service no longer there: its tabs' popup cleared once.
    const removed = await startWorker({ tabs, registered: [{ id: 'svc-example-tracker', matches: [`${ORIGIN}/*`] }] });
    assert.deepEqual(removed.calls.setPopup, [{ tabId: 1, popup: '' }, { tabId: 2, popup: '' }]);
  });
});

describe('the worker while another person is signed in to Talentia (1.100)', () => {
  const badge = { v: 1, at: Date.now(), company: '999001', receipts: 3, approvals: 0, soon: 10, month: '2026-12', deadline: '2026-12-15', texts: { title: 'PO Boost', open: 'Open', asOf: '', notify: '', notifyTitle: '' } };
  const saved = (locked) => ({ [ORG_KEY]: org, badgeState: badge, profileSync: { v: 2, on: true, choice: true, deviceId: 'd1' }, dataOwner: { origin: 'https://acme.finance.talentiacloud.com', userId: 'ada' }, dataLock: { generation: 'g1', locked } });

  it('counts nothing on the icon, serves no companion and syncs nothing; the draft being typed is still saved', async () => {
    const start = async (locked) => {
      const w = await startWorker({ saved: saved(locked) });
      globalThis.chrome.storage.onChanged.fire({ dataLock: { newValue: { locked } } }, 'local');
      await settle();
      return w;
    };
    const own = await start(false);
    assert.equal(own.calls.badge.at(-1), '3');
    assert.ok(own.calls.synced > 0);
    const w = await start(true);
    assert.equal(w.calls.badge.at(-1), '');
    assert.equal(await w.fromTab(1, hello(1)), null);
    assert.equal(await w.fromApp({ kind: 'svc-request', request: { service: 'example-tracker', action: 'reviewPlan' } }), null);
    for (const op of ['now', 'on', 'status']) assert.equal(await w.fromApp({ kind: 'profile-sync', op }), null);
    assert.deepEqual([w.session[TABS_KEY], w.calls.synced], [undefined, 0]);
    await w.fromApp({ kind: 'draft-left', left: { draft: { id: 'd_1', updatedAt: 2 }, seen: null, typed: true, spare: 'd_2' }, generation: null });
    assert.ok(w.local.drafts.d_1);
  });

  it('a tab closed as the next person starts with theirs: what a tab still open had said does not come back', async () => {
    const w = await startWorker({ saved: saved(false) });
    for (const id of [1, 2]) {
      await w.fromTab(id, hello(id));
      await w.fromTab(id, { kind: 'svc-ready' });
    }
    // The other tab closed as usual: this one kept.
    w.events.onRemoved.fire(2);
    await settle();
    assert.deepEqual([Object.keys(w.session[TABS_KEY]), Object.keys(w.session[READY_KEY])], [['1'], ['1']]);
    await w.fromTab(2, hello(2));
    const { get } = globalThis.chrome.storage.session;
    let go;
    const held = new Promise((resolve) => { go = resolve; });
    globalThis.chrome.storage.session.get = async (keys) => { const got = await get(keys); await held; return got; };
    w.events.onRemoved.fire(2);
    await settle();
    w.local.dataLock = { generation: 'g2', locked: true, name: 'SAMPLE Ben', at: 1 };
    const fresh = startFresh('g2');
    await settle();
    go();
    assert.equal(await fresh, 'done');
    await settle();
    assert.deepEqual(w.session, {});
  });

  it('a sync command is for the person whose page asked, whatever it waited for before it came', async () => {
    const paused = { v: 2, on: false, paused: true };
    const w = await startWorker({ saved: { ...saved(false), dataGeneration: 'now', profileSync: paused } });
    const ask = (mark) => w.fromApp({ kind: 'profile-sync', op: 'resume', mark });
    for (const mark of [{ data: 'before', lock: 'g1' }, { data: 'now', lock: null }]) assert.equal(await ask(mark), null);
    assert.deepEqual([w.local.profileSync, w.calls.synced], [paused, 0]);
    assert.equal((await ask({ data: 'now', lock: 'g1' })).status.on, true);
  });

  it('so is a request handed over, and the page asked for: another person\'s opens PO Boost at most', async () => {
    const w = await startWorker({ saved: { ...saved(false), dataGeneration: 'now' } });
    const opened = [];
    globalThis.chrome.tabs.create = async ({ url }) => { opened.push(url.split('/').pop()); return { id: 500 }; };
    const request = { service: 'example-tracker', action: 'reviewPlan', month: '2026-12', tabId: 3, label: 'SAMPLE Ada' };
    const ask = async (mark) => [
      await w.fromApp({ kind: 'svc-request', request, mark }), await w.fromApp({ kind: 'svc-open', route: { who: 'SAMPLE Ada', pos: [{ company: '999001', po: '90001' }] }, mark }),
    ];
    assert.deepEqual(await ask({ data: 'before', lock: 'g1' }), [null, { ok: true }]);
    assert.deepEqual([opened, w.session[REQUEST_KEY]], [['app.html'], undefined]);
    assert.deepEqual(await ask({ data: 'now', lock: 'g1' }), [{ ok: true }, { ok: true }]);
    assert.match(opened.at(-1), /^app\.html#.*90001/);
    assert.equal(w.session[REQUEST_KEY].label, 'SAMPLE Ada');
    assert.deepEqual(w.session[REQUEST_KEY].mark, { data: 'now', lock: 'g1' });
  });

  it('hands a request over once a page taking one is done with it', async () => {
    const w = await startWorker({ saved: { ...saved(false), dataGeneration: 'now' } });
    globalThis.chrome.tabs.create = async () => ({ id: 500 });
    let taken;
    const taking = navigator.locks.request('po-boost-svc-request', () => new Promise((resolve) => { taken = resolve; }));
    const over = w.fromApp({ kind: 'svc-request', request: { service: 'example-tracker', action: 'reviewPlan', month: '2026-12', tabId: 3 }, mark: { data: 'now', lock: 'g1' } });
    await settle();
    assert.equal(w.session[REQUEST_KEY], undefined);
    taken();
    await taking;
    assert.deepEqual(await over, { ok: true });
    assert.equal(w.session[REQUEST_KEY].action, 'reviewPlan');
  });

  it('a page asked for while its tab is looked up, and the next person starts with theirs meanwhile: PO Boost alone opens', async () => {
    const route = { who: 'SAMPLE Ada', pos: [{ company: '999001', po: '90001' }] };
    for (const open of [true, false]) {
      for (const fresh of [true, false]) {
        const w = await startWorker({ saved: { ...saved(false), dataGeneration: 'now' } });
        const pages = [];
        let looked;
        let go;
        const looking = new Promise((resolve) => { looked = resolve; });
        const held = new Promise((resolve) => { go = resolve; });
        Object.assign(globalThis.chrome.tabs, { create: async ({ url }) => { pages.push(url); return { id: 500 }; }, update: async (id, { url = '' }) => { pages.push(url); } });
        globalThis.chrome.runtime.getContexts = async () => { looked(); await held; return open ? [{ documentUrl: `chrome-extension://${ID}/app.html`, tabId: 8 }] : []; };
        const asked = w.fromApp({ kind: 'svc-open', route, mark: { data: 'now', lock: 'g1' } });
        await looking;
        if (fresh) {
          w.local.dataLock = { generation: 'g2', locked: true, name: 'SAMPLE Ben', at: 1 };
          assert.equal(await startFresh('g2'), 'done');
        }
        go();
        assert.deepEqual(await asked, { ok: true });
        assert.deepEqual([pages.length, /SAMPLE|90001/.test(pages[0])], [1, !fresh], `${open ? 'open' : 'closed'}, ${fresh ? 'fresh' : 'same person'}`);
      }
    }
  });

  it('PO Boost reloaded on a page: opened there again for the same person only', async () => {
    const reloadReopen = () => ({ hash: '#orders?who=SAMPLE%20Ada', at: Date.now() });
    for (const [locked, page] of [[false, 'app.html#orders?who=SAMPLE%20Ada'], [true, 'app.html']]) {
      const pages = [];
      const began = startWorker({ saved: { ...saved(locked), reloadReopen: reloadReopen() } });
      globalThis.chrome.tabs.create = async ({ url }) => { pages.push(url.split('/').pop()); return { id: 500 }; };
      const w = await began;
      assert.deepEqual([pages, w.local.reloadReopen], [[page], undefined]);
    }
  });
});
