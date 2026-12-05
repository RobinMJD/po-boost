import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSignIn } from '../../../extension/lib/sign-in.js';
import { createAuthTabs } from '../../../extension/lib/auth-tab.js';

const BASE = 'https://talentia.example';
const PORTAL = `${BASE}/talentiaAdmin/pages/index.jsf`;
const TILE = `${BASE}/talentiaAdmin/SSOServlet?parm=x`;
const FINANCE = `${BASE}/talentiafinance/dashboard.shell.jsp?sessionId=0`;
const LOGIN = `${BASE}/talentiafinance/dashboard.login.jsp`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

// The browser as the flow sees it: tabs in the "PO Boost" group (lib/auth-tab.js), every call recorded.
function fakeTabs() {
  let next = 100;
  const calls = [];
  return {
    calls,
    open: async (url) => { const id = next++; calls.push(['open', id, url]); return { id }; },
    show: async (id) => { calls.push(['show', id]); return true; },
    close: async (id) => { calls.push(['close', id]); },
    back: async () => { calls.push(['back']); },
  };
}
function fakeBrowser() {
  const calls = [];
  return {
    calls,
    tabs: {
      update: async (tabId, { url }) => { calls.push(['navigate', tabId, url]); },
      get: async (tabId) => ({ id: tabId, url: PORTAL }),
    },
  };
}

function setup({ answers = ['no', 'yes'], tile = { url: TILE, label: 'FINANCE_ACME_PROD' }, idleMs = 30, ssoTimeoutMs = 5000 } = {}) {
  const api = fakeBrowser();
  const tabs = fakeTabs();
  const done = [];
  const queue = [...answers];
  const flow = createSignIn({
    api, tabs, baseUrl: BASE, signInName: 'acme', idleMs, ssoTimeoutMs,
    isSignedIn: async () => (queue.length > 1 ? queue.shift() : queue[0]),
    findFinanceEntry: typeof tile === 'function' ? tile : async () => tile,
    onDone: (ok, extra) => done.push([ok, extra.closed || false]),
  });
  const load = (tabId, url) => flow.onTabUpdated(tabId, { status: 'complete' }, { id: tabId, url });
  return { api, tabs, flow, done, load };
}

describe('sign-in tab', () => {
  it('opens in the background, closes only once Finance answers (the portal alone is not enough), never shown', async () => {
    const { api, tabs, flow, done, load } = setup();
    await flow.start();
    assert.deepEqual(tabs.calls.map(([c, id]) => [c, id]), [['open', 100]]);
    load(100, PORTAL);
    await settle();
    assert.deepEqual(api.calls.at(-1), ['navigate', 100, TILE], 'the Finance tile opens in the same tab');
    assert.equal(flow.state.phase, 'finance');
    load(100, FINANCE);
    await settle();
    assert.deepEqual(tabs.calls.slice(1), [['close', 100]], 'closed; the user stayed where they were');
    assert.deepEqual(done, [[true, false]]);
    assert.equal(flow.state, null);
  });

  it('a sign-in page left waiting (Microsoft asks something) brings the tab forward; PO Boost comes back once signed in', async () => {
    const { tabs, flow, done, load } = setup({ answers: ['yes'] });
    await flow.start();
    // Microsoft's pages: PO Boost cannot read their address. One that loads and is followed by another is no question.
    load(100, undefined);
    flow.onTabUpdated(100, { status: 'loading' }, { id: 100 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(flow.state.shown, false, 'passed on at once: nothing to answer');
    load(100, undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(tabs.calls.slice(1), [['show', 100]]);
    assert.deepEqual([flow.state.phase, flow.state.shown], ['sso', true]);
    load(100, PORTAL);
    await settle();
    assert.deepEqual(tabs.calls.slice(2), [['close', 100], ['back']]);
    assert.deepEqual(done, [[true, false]]);
  });

  it('a step that is not signing in is said in PO Boost first: the tab stays in the background until asked for', async () => {
    const { api, tabs, flow, done, load } = setup({ answers: ['error'] });
    await flow.start();
    load(100, PORTAL);
    await settle();
    assert.deepEqual([flow.state.phase, flow.state.reason, flow.state.shown], ['manual', 'error', false]);
    assert.ok(!tabs.calls.some(([c]) => c === 'show' || c === 'close') && !done.length);
    await flow.showPortal();
    assert.deepEqual(api.calls.at(-1), ['navigate', 100, PORTAL]);
    assert.deepEqual(tabs.calls.at(-1), ['show', 100], 'the user asked for it');
  });

  it('a user taken to the tab is brought back to PO Boost when the step left is not signing in', async () => {
    const { tabs, flow, load } = setup({ answers: ['no'], tile: async () => null });
    await flow.start();
    load(100, undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    load(100, PORTAL);
    await settle();
    assert.deepEqual([flow.state.phase, flow.state.reason, flow.state.shown], ['manual', 'no_tile', false]);
    assert.deepEqual(tabs.calls.slice(1), [['show', 100], ['back']]);
  });

  it('a sign-in taking too long is said in PO Boost, the tab left where it is', async () => {
    const { tabs, flow } = setup({ ssoTimeoutMs: 20, idleMs: 1000 });
    await flow.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual([flow.state.phase, flow.state.reason], ['manual', 'slow']);
    assert.ok(!tabs.calls.some(([c]) => c === 'show'));
  });

  it('Finance answering its login page in the tab ends the automatic part; elsewhere it is ignored', async () => {
    const { flow, load } = setup();
    await flow.start();
    load(555, LOGIN);
    await settle();
    assert.equal(flow.state.phase, 'sso', 'another tab on the login page changes nothing');
    load(100, LOGIN);
    await settle();
    assert.deepEqual([flow.state.phase, flow.state.reason], ['manual', 'finance_login']);
  });

  it('Finance opened in another tab (the user clicked the tile) completes the sign-in', async () => {
    const { tabs, flow, done, load } = setup({ answers: ['yes'] });
    await flow.start();
    load(555, FINANCE);
    await settle();
    assert.deepEqual(tabs.calls.at(-1), ['close', 100]);
    assert.deepEqual(done, [[true, false]]);
  });

  it('a late step of a closed sign-in never drives the next one', async () => {
    const pending = deferred();
    const { api, flow, done, load } = setup({ answers: ['no'], tile: () => pending.promise });
    await flow.start();
    load(100, PORTAL);
    await settle();
    flow.onTabRemoved(100);
    await settle();
    assert.deepEqual(done, [[false, true]]);
    await flow.start();
    pending.resolve({ url: TILE, label: 'FIN' });
    await settle();
    assert.ok(!api.calls.some(([c, tab]) => c === 'navigate' && tab === 101), JSON.stringify(api.calls));
    assert.equal(flow.state.phase, 'sso');
  });

  it('a second Sign in click shows the tab instead of opening another', async () => {
    const { tabs, flow } = setup();
    await Promise.all([flow.start(), flow.start()]);
    await flow.start();
    assert.equal(tabs.calls.filter(([c]) => c === 'open').length, 1);
    assert.deepEqual(tabs.calls.at(-1), ['show', 100]);
  });
});

// chrome.tabs / tabGroups / windows as the sign-in tabs use them.
function chromeLike({ groups = true } = {}) {
  let nextTab = 20;
  let nextGroup = 7;
  const calls = [];
  const tabsById = new Map([[10, { id: 10, windowId: 1, index: 3, groupId: -1 }]]);
  const groupsById = new Map();
  const api = {
    calls,
    tabs: {
      getCurrent: async () => tabsById.get(10),
      create: async (props) => { const tab = { id: nextTab++, windowId: props.windowId ?? 1, index: props.index, groupId: -1 }; tabsById.set(tab.id, tab); calls.push(['create', props]); return tab; },
      get: async (id) => tabsById.get(id),
      update: async (id, props) => { calls.push(['update', id, props]); return tabsById.get(id); },
      remove: async (id) => { tabsById.delete(id); calls.push(['remove', id]); },
      ...(groups ? {
        group: async ({ tabIds, groupId, createProperties }) => {
          const id = groupId ?? nextGroup++;
          if (!groupsById.has(id)) groupsById.set(id, { id, windowId: createProperties.windowId });
          for (const t of tabIds) tabsById.get(t).groupId = id;
          calls.push(['group', tabIds, groupId ?? 'new']);
          return id;
        },
      } : {}),
    },
    ...(groups ? {
      tabGroups: {
        get: async (id) => { if (!groupsById.has(id)) throw new Error('No group'); return groupsById.get(id); },
        update: async (id, props) => { calls.push(['groupUpdate', id, props]); },
      },
    } : {}),
    windows: { update: async (id, props) => { calls.push(['window', id, props]); } },
    dropGroup: (id) => groupsById.delete(id),
  };
  return api;
}

describe('sign-in tabs', () => {
  it('open next to PO Boost, in the background, in one collapsed "PO Boost" group, made again once gone', async () => {
    const api = chromeLike();
    const tabs = createAuthTabs({ api });
    const a = await tabs.open('https://login.example/a');
    assert.deepEqual(api.calls[0], ['create', { url: 'https://login.example/a', active: false, windowId: 1, index: 4 }]);
    assert.deepEqual(api.calls.slice(1, 3), [['group', [a.id], 'new'], ['groupUpdate', 7, { title: 'PO Boost', color: 'blue', collapsed: true }]]);
    const b = await tabs.open('https://login.example/b');
    assert.deepEqual(api.calls.find(([c, ids]) => c === 'group' && ids[0] === b.id), ['group', [b.id], 7], 'the same group');
    api.dropGroup(7);
    const c = await tabs.open('https://login.example/c');
    assert.deepEqual(api.calls.find(([k, ids]) => k === 'group' && ids[0] === c.id), ['group', [c.id], 'new']);
  });

  it('show expands the group and focuses its window; back returns to PO Boost; without tab groups, a background tab all the same', async () => {
    const api = chromeLike();
    const tabs = createAuthTabs({ api });
    const tab = await tabs.open('https://login.example/a');
    api.calls.length = 0;
    await tabs.show(tab.id);
    assert.deepEqual(api.calls, [['groupUpdate', 7, { collapsed: false }], ['update', tab.id, { active: true }], ['window', 1, { focused: true }]]);
    api.calls.length = 0;
    await tabs.back();
    assert.deepEqual(api.calls, [['update', 10, { active: true }], ['window', 1, { focused: true }]]);
    const plain = chromeLike({ groups: false });
    const t2 = await createAuthTabs({ api: plain }).open('https://login.example/a');
    assert.deepEqual(plain.calls.map(([c]) => c), ['create']);
    assert.equal(t2.groupId, -1);
  });
});
