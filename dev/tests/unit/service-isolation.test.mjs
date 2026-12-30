// Each service's requests kept to that service (1.75.1): PO Boost's page script resolves every request against the origin
// it started on (a <base> the page adds cannot send it elsewhere) and says that origin in every answer; a request through
// a tab is refused unless the tab, and its answer, are the service's; with two services allowing the same, the plan's,
// the snapshot's and the review's service is the one asked, with its own scope. Made-up values.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { sameOriginUrl, answerFrom } from '../../../extension/lib/service-protocol.js';
import { viaTab, confirmManifest, allowSite, disconnectSite, siteAllowed } from '../../../extension/lib/service-client.js';
import { parseOrgSettings } from '../../../extension/lib/org-config.js';
import { companionOf, planServiceOf, servicesWith, planNames, planNeedsService } from '../../../extension/ui/companion.js';
import { planKey, planEtagOf, sendEntries, watchServiceRequests } from '../../../extension/ui/service-actions.js';
import * as store from '../../../extension/lib/store.js';
import { scopedOrders } from '../../../extension/lib/companion-snapshot.js';

const A = 'https://tracker-a.example.com';
const B = 'https://tracker-b.example.com';
const PAGE = new URL('../../../extension/service/page.js', import.meta.url);

// The page script run on `origin`, its fetch watched; resolves to { send(msg) → answer, fetched: [url] }.
// `said`: what it says to PO Boost (`reply` answers it); `posted`: what it posts on the page; `hear(data, from)`: a
// message event of the page.
async function pageScript(origin, answers = () => ({ status: 200, body: '{}' }), { reply = () => null, version = '1.75.0', local = { get: async () => ({}) } } = {}) {
  const listeners = [];
  const fetched = [];
  const said = [];
  const posted = [];
  let onMessage;
  const response = ({ status, body = '', url, headers = {} }) => ({
    status, ok: status >= 200 && status < 300, type: 'basic', redirected: false, url, body: typeof body === 'string' ? undefined : body,
    headers: { get: (k) => ({ 'content-type': 'application/json', ...headers })[k.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : ''),
  });
  const sandbox = {
    URL, URLSearchParams, TextEncoder, TextDecoder, Blob, FormData, crypto: globalThis.crypto, Error, JSON, Number, String, Object, Array, Promise, Infinity,
    location: { origin, href: `${origin}/po-boost` },
    fetch: async (url, init) => {
      assert.equal(typeof url, 'string', 'an absolute address, never a relative one');
      fetched.push({ url, method: init?.method || 'GET', headers: { ...init?.headers } });
      return response({ url, ...await answers(url, init) });
    },
    chrome: {
      runtime: {
        id: 'abcdefghijklmnop', getManifest: () => ({ version }),
        sendMessage: async (m) => { said.push(JSON.parse(JSON.stringify(m))); return reply(m); }, onMessage: { addListener: (fn) => listeners.push(fn) },
      },
      storage: { local },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.top = sandbox;
  sandbox.addEventListener = (type, fn) => { if (type === 'message') onMessage = fn; };
  sandbox.postMessage = (m, to) => posted.push([JSON.parse(JSON.stringify(m)), to]);
  vm.runInNewContext(await readFile(PAGE, 'utf8'), sandbox);
  // The page's `window` as the script sees it (the context's global, not the sandbox object).
  const win = vm.runInContext('window', sandbox);
  // Its answers, as plain objects (made in the page script's own realm).
  const send = (msg, url = 'chrome-extension://abcdefghijklmnop/app.html') => new Promise((resolve) => {
    const done = (v) => resolve(v === undefined ? v : JSON.parse(JSON.stringify(v)));
    if (!listeners[0](msg, { id: 'abcdefghijklmnop', url }, done)) done(undefined);
  });
  const hear = async (data, { source = win, origin: from = origin } = {}) => {
    onMessage({ data, source, origin: from });
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { send, fetched, said, posted, hear };
}

describe('the page channel (service/page.js)', () => {
  const nonce = 'n0nce-abcdefghij';
  const hello = { channel: 'companion', v: 1, type: 'hello', id: 'a1b2c3', nonce, payload: { context: { kind: 'list' } } };
  const offer = { ...hello, id: 'd4', type: 'offer', payload: { action: 'reviewPlan', month: '2026-12', extra: 'x' } };
  const reply = (m) => (m.kind === 'svc-hello' ? { ok: true, version: '1.75.0' } : m.kind === 'svc-offer' ? { status: 'failed', summary: `no ${'x'.repeat(300)}` } : null);
  const acks = (page) => page.posted.filter(([m]) => m.type === 'hello-ack');

  it('answers a hello of its own window and origin once PO Boost acknowledged it, ignoring any other message', async () => {
    const page = await pageScript(A, undefined, { reply });
    for (const [data, from] of [[hello, { source: {} }], [hello, { origin: B }], [{ ...hello, channel: 'other' }], [{ ...hello, v: 2 }],
      [{ ...hello, nonce: 'short' }], [{ ...hello, payload: { big: 'x'.repeat(70 * 1024) } }], [{ ...hello, type: 'result' }], [offer]]) await page.hear(data, from);
    assert.deepEqual([page.said.filter((m) => m.kind !== 'svc-ready'), page.posted], [[], []], 'nothing passed on, nothing answered (an offer before the hello too)');
    await page.hear(hello);
    assert.deepEqual(page.said.at(-1), { kind: 'svc-hello', id: 'a1b2c3', nonce, context: { kind: 'list' }, url: `${A}/po-boost` });
    const [[ack, to]] = acks(page);
    assert.deepEqual([ack.channel, ack.v, ack.nonce, ack.payload, to], ['companion', 1, nonce, { product: 'PO Boost', version: '1.75.0', protocols: [1], configured: true }, A]);
  });

  it('passes an offer of that nonce, its fields only; results with a known status and a short summary', async () => {
    const page = await pageScript(A, undefined, { reply });
    await page.hear(hello);
    const said = page.said.length;
    await page.hear({ ...offer, nonce: 'n0nce-other-12345' });
    assert.equal(page.said.length, said, 'another nonce: ignored');
    await page.hear(offer);
    assert.deepEqual(page.said.at(-1), { kind: 'svc-offer', id: 'd4', nonce, payload: { action: 'reviewPlan', month: '2026-12', scope: null } });
    const results = () => page.posted.filter(([m]) => m.type === 'result').map(([m]) => [m.payload.status, m.payload.summary.length]);
    assert.deepEqual(results(), [['failed', 200]], 'a refusal answered at once');
    await page.send({ kind: 'svc-result', origin: A, nonce, action: 'reviewPlan', status: 'weird', summary: 'x' });
    await page.send({ kind: 'svc-result', origin: A, nonce: 'n0nce-other-12345', action: 'reviewPlan', status: 'done', summary: 'x' });
    await page.send({ kind: 'svc-result', origin: A, nonce, action: 'reviewPlan', status: 'done', summary: 'y'.repeat(300) });
    assert.deepEqual(results(), [['failed', 200], ['done', 200]]);
  });

  it('sends X-Companion and its version always; on POST the token, the fixed headers and the idempotency key', async () => {
    const page = await pageScript(A, (url) => (url.endsWith('/api/antiforgery') ? { status: 200, body: '{"token":"t0k"}' } : { status: 200, body: '{}' }));
    await page.send({ kind: 'svc-fetch', origin: A, req: { method: 'GET', path: '/api/po-boost/receipt-plan', etag: '"abc"' } });
    await page.send({ kind: 'svc-fetch', origin: A, req: { method: 'POST', path: '/api/po-boost/receipts', body: { json: {} }, idempotencyKey: 'k1', post: {
      antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, headers: { 'X-Act-As-Session': 'none', Cookie: 'x', 'X-Companion': 'other', 'X-Long': 'é' },
    } } });
    const base = { 'X-Companion': 'po-boost/1', 'X-Companion-Version': '1.75.0', Accept: 'application/json' };
    assert.deepEqual(page.fetched.map((f) => f.headers), [
      { ...base, 'If-None-Match': '"abc"' },
      base,
      { ...base, 'X-Act-As-Session': 'none', 'X-XSRF-TOKEN': 't0k', 'Idempotency-Key': 'k1', 'Content-Type': 'application/json' },
    ]);
    // Not a plain semver: not sent.
    const beta = await pageScript(A, undefined, { version: '1.75.0-beta' });
    await beta.send({ kind: 'svc-fetch', origin: A, req: { method: 'GET', path: '/x' } });
    assert.equal(beta.fetched[0].headers['X-Companion-Version'], undefined);
  });
});

describe('the page script\'s requests stay on its origin', () => {
  it('resolves a path against the origin only, refusing any other', () => {
    assert.equal(sameOriginUrl('/api/po-boost/receipts', A), `${A}/api/po-boost/receipts`);
    assert.equal(sameOriginUrl('/a?month=2026-12', A), `${A}/a?month=2026-12`);
    assert.equal(sameOriginUrl('https://attacker.example/x', A), null);
    assert.equal(sameOriginUrl('//attacker.example/x', A), null);
    assert.equal(answerFrom({ origin: A }, A), true);
    assert.equal(answerFrom({ origin: B }, A), false);
    assert.equal(answerFrom({}, A), false);
  });

  it('fetches absolute addresses on the origin it started on, the token too, and says its origin', async () => {
    const page = await pageScript(A, (url) => (url.endsWith('/api/antiforgery') ? { status: 200, body: '{"token":"t0k"}' } : { status: 201, body: '{}' }));
    const answer = await page.send({ kind: 'svc-fetch', origin: A, req: { method: 'POST', path: '/api/po-boost/receipts', body: { json: { a: 1 } }, post: { antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, headers: {} } } });
    assert.deepEqual(page.fetched.map(({ url, method }) => ({ url, method })), [{ url: `${A}/api/antiforgery`, method: 'GET' }, { url: `${A}/api/po-boost/receipts`, method: 'POST' }]);
    assert.equal(answer.status, 201);
    assert.equal(answer.origin, A);
    // A path leaving the site: refused before any request.
    const refused = await page.send({ kind: 'svc-fetch', origin: A, req: { method: 'GET', path: '//attacker.example/x' } });
    assert.deepEqual([refused.refused, refused.origin, page.fetched.length], [true, A, 2]);
    assert.deepEqual(await page.send({ kind: 'svc-ping' }), { ok: true, origin: A });
  });

  it('refuses a request or a result meant for another origin (the tab went elsewhere since PO Boost checked it)', async () => {
    const page = await pageScript(A);
    for (const msg of [{ kind: 'svc-fetch', origin: B, req: { method: 'GET', path: '/api/po-boost/manifest' } }, { kind: 'svc-fetch', req: { method: 'GET', path: '/x' } }]) {
      assert.deepEqual(await page.send(msg), { status: 0, refused: true, otherOrigin: true, origin: A });
    }
    assert.deepEqual(await page.send({ kind: 'svc-result', origin: B, nonce: 'n0nce-abcdefghij', action: 'reviewPlan', status: 'done' }), { status: 0, refused: true, otherOrigin: true, origin: A });
    assert.equal(page.fetched.length, 0);
  });

  it('takes an answer that came from another site as none, the token\'s too', async () => {
    const page = await pageScript(A, () => ({ status: 200, body: '{"token":"t0k"}', url: 'https://attacker.example/x' }));
    const answer = await page.send({ kind: 'svc-fetch', origin: A, req: { method: 'GET', path: '/api/po-boost/manifest' } });
    assert.deepEqual([answer.status, answer.redirected, answer.text, answer.origin], [0, true, undefined, A]);
    const post = await page.send({ kind: 'svc-fetch', origin: A, req: { method: 'POST', path: '/api/po-boost/receipts', body: { json: {} }, post: { antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, headers: {} } } });
    assert.deepEqual([post.redirected, page.fetched.map((f) => f.method)], [true, ['GET', 'GET']], 'nothing posted after a token from elsewhere');
  });

  it('reads an answer no further than its limit, counted in bytes', async () => {
    const read = { bytes: 0, canceled: 0 };
    // A streamed body of `count` chunks of 400 'é' (800 bytes), its reading and canceling counted.
    const streamed = (count, headers = {}) => {
      let sent = 0;
      const chunk = new TextEncoder().encode('é'.repeat(400));
      const cancel = async () => { read.canceled += 1; };
      return {
        status: 200, headers,
        body: { cancel, getReader: () => ({ cancel, read: async () => (sent++ < count ? (read.bytes += chunk.length, { done: false, value: chunk }) : { done: true }) }) },
      };
    };
    const get = async (answer) => {
      Object.assign(read, { bytes: 0, canceled: 0 });
      const page = await pageScript(A, () => answer);
      return page.send({ kind: 'svc-fetch', origin: A, req: { method: 'GET', path: '/api/po-boost/manifest', max: 2000 } });
    };
    assert.equal((await get(streamed(2))).text, 'é'.repeat(800));
    const over = await get(streamed(50));
    assert.deepEqual([over.network, over.large, over.text, read.bytes, read.canceled], [true, true, undefined, 2400, 1], 'stopped at the chunk past the limit');
    const declared = await get(streamed(50, { 'content-length': '40000' }));
    assert.deepEqual([declared.large, read.bytes, read.canceled], [true, 0, 1]);
  });
});

describe('a request through a tab: only the service\'s own', () => {
  const service = { id: 'tracker-a', origin: A };
  const stub = (tabs, answer) => {
    globalThis.chrome = {
      tabs: {
        get: async (id) => tabs.find((tab) => tab.id === id) || null,
        query: async () => tabs,
        sendMessage: async () => answer,
      },
      storage: { local: { get: async () => ({}) }, session: { get: async () => ({}) } },
    };
  };
  it('refuses a tab of another site, and an answer from another origin', async () => {
    stub([{ id: 7, url: `${B}/po-boost` }, { id: 8, url: `${A}/po-boost` }], { status: 200, origin: A, contentType: 'application/json', text: '{}' });
    assert.equal((await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' }, { tabId: 7 })).problem.key, 'svc.err.otherSite');
    const ok = await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' }, { tabId: 8 });
    assert.deepEqual([ok.status, ok.problem, ok.tabId], [200, null, 8]);
    // The tab given closed since: another of the service's tabs.
    const other = await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' }, { tabId: 99 });
    assert.deepEqual([other.status, other.tabId], [200, 8]);
    stub([{ id: 8, url: `${A}/po-boost` }], { status: 200, origin: B, text: '{}' });
    assert.equal((await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' }, { tabId: 8 })).problem.key, 'svc.err.otherSite');
    stub([{ id: 8, url: `${A}/po-boost` }], { status: 200, text: '{}' });
    assert.equal((await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' })).problem.key, 'svc.err.otherSite', 'an answer that says no origin');
    delete globalThis.chrome;
  });
});

describe('two services allowing the same: each request with its own service', () => {
  const svc = (id, origin, suppliers, extra = {}) => ({
    id, name: id, origin, manifest: '/api/po-boost/manifest', channel: 'companion/1', auth: 'session',
    features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', pageHandoff: 'allow' }, scope: { companies: [], suppliers }, ...extra,
  });
  const { settings: org } = parseOrgSettings({
    format: 'po-boost-organization', version: 2, talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' },
    services: [svc('tracker-a', A, ['F000001']), svc('tracker-b', B, ['F000002'], { features: { receivePlan: 'allow', sendReceipts: 'allow', sendSnapshot: 'allow', peopleNames: 'allow' } })],
  });
  const ctx = { config: { org }, companionPlan: null };
  const [a, b] = servicesWith(ctx, 'sendSnapshot');
  const orders = [{ number: '97001', company: '999001', supplierCode: 'F000001' }, { number: '97002', company: '999001', supplierCode: 'F000002' }];

  it('the snapshot asked by B: B\'s scope, never A\'s', () => {
    assert.deepEqual([a.id, b.id], ['tracker-a', 'tracker-b']);
    assert.deepEqual(scopedOrders(orders, companionOf(ctx, b)).map((o) => o.number), ['97002']);
    assert.deepEqual(scopedOrders(orders, companionOf(ctx, a)).map((o) => o.number), ['97001']);
    assert.equal(companionOf(ctx, b).name, 'tracker-b');
  });

  it('the plan taken from B is B\'s: its name, its people\'s names, where its results go', () => {
    assert.equal(planServiceOf(ctx), null, 'no plan: no service (1.75.2: never the first in its place)');
    const plan = { month: '2026-12', service: 'tracker-b', items: [] };
    assert.equal(planServiceOf(ctx, plan).id, 'tracker-b');
    assert.equal(planNames(ctx, planServiceOf(ctx, plan)), true);
    assert.equal(planNames(ctx, planServiceOf(ctx, { ...plan, service: 'tracker-a' })), false);
    assert.equal(planServiceOf(ctx, { ...plan, service: 'gone' }), null, 'a service no longer there: none');
    // A plan kept before 1.75.1 (no service), or whose service is gone: asked; one the user said is of none: not.
    assert.equal(planNeedsService(ctx, { month: '2026-12', items: [] }), true);
    assert.equal(planNeedsService(ctx, { ...plan, service: 'gone' }), true);
    assert.equal(planNeedsService(ctx, { ...plan, service: '' }), false);
    assert.equal(planNeedsService(ctx, plan), false);
  });

  it('a plan\'s ETag is its service\'s, for that very plan only (1.75.2)', () => {
    const planB = { month: '2026-12', service: 'tracker-b', importedAt: 1, generatedAt: '2026-12-14T07:30:00Z', items: [] };
    const c = { config: { org }, companionPlan: planB, planEtags: { 'tracker-b': { month: '2026-12', scope: '', etag: '"e1"', plan: planKey(planB) } } };
    assert.equal(planEtagOf(c, b, '2026-12'), '"e1"');
    assert.equal(planEtagOf(c, a, '2026-12'), null, 'B\'s plan kept: never an ETag for A (A\'s 304 would open B\'s plan)');
    assert.equal(planEtagOf({ ...c, planEtags: { 'tracker-a': { month: '2026-12', scope: '', etag: '"e1"', plan: planKey(planB) } } }, a, '2026-12'), null);
    assert.equal(planEtagOf(c, b, '2027-01'), null);
    assert.equal(planEtagOf({ ...c, companionPlan: { ...planB, importedAt: 2 } }, b, '2026-12'), null, 'another plan of B since (a file, another tab)');
    assert.equal(planEtagOf({ ...c, planEtags: {} }, b, '2026-12'), null);
  });
});

describe('reaching the service\'s tab (1.77.1)', () => {
  const service = { id: 'tracker-a', origin: A };
  it('the page script says it is ready as it starts; started again in a page where a connected copy runs, that copy only says it again', async () => {
    const said = [];
    const listeners = [];
    const sandbox = {
      URL, URLSearchParams, TextEncoder, crypto: globalThis.crypto, Error, JSON, Number, String, Object, Array, Promise, Infinity, location: { origin: A, href: `${A}/po-boost` },
      chrome: { runtime: { id: 'abcdefghijklmnop', sendMessage: async (m) => { said.push(m.kind); return null; }, onMessage: { addListener: (fn) => listeners.push(fn) } } },
      addEventListener: () => {}, postMessage: () => {},
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.top = sandbox;
    const code = await readFile(PAGE, 'utf8');
    vm.runInNewContext(code, sandbox);
    assert.deepEqual([said, listeners.length], [['svc-ready'], 1]);
    vm.runInNewContext(code, sandbox);
    assert.deepEqual([said, listeners.length], [['svc-ready', 'svc-ready'], 1], 'one copy answering, said ready again');
    // PO Boost reloaded meanwhile: the earlier copy cut off from it; the new one starts.
    sandbox.chrome.runtime.id = undefined;
    sandbox.chrome = { runtime: { id: 'abcdefghijklmnop', sendMessage: async (m) => { said.push(m.kind); return null; }, onMessage: { addListener: (fn) => listeners.push(fn) } } };
    const old = sandbox.poBoostCompanionPage;
    old.alive = () => false;
    vm.runInNewContext(code, sandbox);
    assert.deepEqual([said.length, listeners.length], [3, 2]);
  });

  it('a tab of the service where no page script answers: started there again (its file, top frame, isolated world), then asked; none: no tab; never started on another site', async () => {
    const injected = [];
    let live = false;
    const answer = { status: 200, origin: A, contentType: 'application/json', text: '{}' };
    const stub = (tabs) => {
      globalThis.chrome = {
        tabs: {
          get: async (id) => tabs.find((tab) => tab.id === id) || null,
          query: async () => tabs,
          sendMessage: async (id, msg) => {
            if (!live) throw new Error('Could not establish connection. Receiving end does not exist.');
            return msg.kind === 'svc-ping' ? { ok: true, origin: A } : answer;
          },
        },
        scripting: { executeScript: async (opts) => { injected.push(opts); live = true; return [{}]; } },
        permissions: { contains: async () => true },
        storage: { local: { get: async () => ({}) }, session: { get: async () => ({}) } },
      };
    };
    stub([{ id: 8, url: `${A}/po-boost` }]);
    const ok = await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' });
    assert.deepEqual([ok.status, ok.problem, ok.tabId], [200, null, 8]);
    assert.deepEqual(injected, [{ target: { tabId: 8, frameIds: [0] }, files: ['service/page.js'], world: 'ISOLATED' }]);
    // Still not answering: said so (reloading the tab helps), not "no tab".
    live = false;
    globalThis.chrome.scripting.executeScript = async (opts) => { injected.push(opts); return [{}]; };
    const stuck = await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' }, { restartMs: 100 });
    assert.deepEqual([stuck.problem.key, stuck.tabId], ['svc.err.unreachable', 8]);
    // No tab of the service, only another site's: nothing started there.
    injected.length = 0;
    stub([{ id: 9, url: `${B}/po-boost` }]);
    assert.equal((await viaTab(service, { method: 'GET', path: '/api/po-boost/manifest' })).problem.key, 'svc.err.noTab');
    assert.deepEqual(injected, []);
    delete globalThis.chrome;
  });

  it('never sends again a POST that may have left: whether the service did it is not known', async () => {
    const post = { method: 'POST', path: '/api/po-boost/receipts', body: { json: {} }, post: { antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, headers: {} } };
    let sends = 0;
    const stub = (error) => {
      sends = 0;
      globalThis.chrome = {
        tabs: { get: async () => null, query: async () => [{ id: 8, url: `${A}/po-boost` }, { id: 9, url: `${A}/po-boost` }], sendMessage: async () => { sends += 1; throw new Error(error); } },
        scripting: { executeScript: async () => [{}] },
        permissions: { contains: async () => true },
        storage: { local: { get: async () => ({}) }, session: { get: async () => ({}) } },
      };
    };
    stub('A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received');
    const lost = await viaTab(service, post);
    assert.deepEqual([lost.problem.key, lost.unknown, sends], ['svc.err.unknown', true, 1]);
    // Never received: the other tabs tried, as before.
    stub('Could not establish connection. Receiving end does not exist.');
    assert.notEqual((await viaTab(service, post, { restartMs: 100 })).problem.key, 'svc.err.unknown');
    assert.equal(sends > 1, true);
    delete globalThis.chrome;
    // In the page: a POST whose answer never came is unknown; a token not read means nothing posted.
    const req = { kind: 'svc-fetch', origin: A, req: post };
    const cut = await pageScript(A, (url) => { if (url.endsWith('/api/po-boost/receipts')) throw new TypeError('Failed to fetch'); return { status: 200, body: '{"token":"t0k"}' }; });
    assert.equal((await cut.send(req)).unknown, true);
    const huge = await pageScript(A, (url) => ({ status: 200, body: url.endsWith('/api/po-boost/receipts') ? 'x'.repeat(70 * 1024) : '{"token":"t0k"}' }));
    assert.equal((await huge.send(req)).unknown, true, 'an answer too large to read did arrive');
    const noToken = await pageScript(A, () => { throw new TypeError('Failed to fetch'); });
    const answer = await noToken.send(req);
    assert.deepEqual([answer.unknown, answer.network, noToken.fetched.length], [undefined, true, 1]);
  });
});


describe('another person signed in while something is on its way to a service (1.100)', () => {
  const service = { id: 'tracker-a', name: 'Tracker A', origin: A, manifest: '/api/po-boost/manifest', features: { sendReceipts: 'allow' } };
  const MANIFEST = {
    schema: 'companion.manifest', version: 1, revision: 1, provider: { name: 'Tracker A', version: '0.1.0' }, user: { name: 'Jane DOE' }, openMonth: '2026-12', closesOn: '2026-12-16',
    antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, postHeaders: {},
    actions: [{ id: 'sendReceipts', label: 'Send results', kind: 'sendReceipts', endpoint: { method: 'POST', path: '/api/po-boost/receipts' } }],
  };
  const LOCK = { generation: 'g2', locked: true, name: 'Bea' };
  const entry = (key) => ({ key, service: 'tracker-a', kind: 'receipt', status: 'waiting', at: Date.now(), body: { schema: 'companion.receipt', version: 1, outcome: 'received', lines: [] } });
  // PO Boost and the page script of the service's tab, on the same storage; `answers` as pageScript's.
  async function browser(answers) {
    const kept = {
      serviceOutbox: [entry('k1'), entry('k2')],
      serviceManifests: { 'tracker-a': { raw: JSON.stringify(MANIFEST), etag: null, at: 1 } },
    };
    const local = {
      get: async (keys) => structuredClone(keys == null ? kept : Object.fromEntries([keys].flat().filter((k) => kept[k] !== undefined).map((k) => [k, kept[k]]))),
      set: async (items) => { Object.assign(kept, structuredClone(items)); },
      clear: async () => { for (const key of Object.keys(kept)) delete kept[key]; },
      remove: async (keys) => { for (const key of [keys].flat()) delete kept[key]; },
    };
    const page = await pageScript(A, (url, init) => {
      if (url.endsWith('/manifest')) return { status: 200, body: JSON.stringify(MANIFEST) };
      return answers(url, init, kept);
    }, { local });
    globalThis.chrome = {
      tabs: { get: async () => null, query: async () => [{ id: 8, url: `${A}/po-boost` }], sendMessage: async (id, msg) => page.send(msg) },
      storage: { local, session: { get: async () => ({}), remove: async () => {} } },
    };
    await store.adoptGeneration();
    const posts = () => page.fetched.filter((f) => f.method === 'POST');
    const statuses = () => kept.serviceOutbox.map((e) => [e.key, e.status, e.problem ?? null]);
    return { page, kept, posts, statuses, done: async () => { delete kept.dataLock; delete kept.dataGeneration; await store.adoptGeneration(); delete globalThis.chrome; } };
  }

  it('locked between two results: the one already sent is recorded, the next one never leaves and keeps waiting', async () => {
    const b = await browser((url, init, kept) => {
      if (init?.method === 'POST') kept.dataLock = LOCK;
      return { status: 201, body: '{"token":"t0k"}' };
    });
    const out = await sendEntries({}, service, ['k1', 'k2']);
    assert.deepEqual([out.sent, out.problems, out.stop?.key, b.posts().length], [1, 0, 'err.staleData', 1]);
    assert.deepEqual(b.statuses(), [['k1', 'sent', null], ['k2', 'waiting', null]]);
    await b.done();
  });

  it('locked while the page script reads the token: no POST, the result keeps waiting, never "maybe sent"', async () => {
    const b = await browser((url, init, kept) => {
      if (url.endsWith('/api/antiforgery')) kept.dataLock = LOCK;
      return { status: 200, body: '{"token":"t0k"}' };
    });
    const out = await sendEntries({}, service, ['k1', 'k2']);
    assert.deepEqual([out.sent, out.stop?.key, out.answer.unknown, b.posts().length], [0, 'err.staleData', undefined, 0]);
    assert.equal(b.page.fetched.at(-1).url, `${A}/api/antiforgery`, 'the token was being read');
    assert.deepEqual(b.statuses(), [['k1', 'waiting', null], ['k2', 'waiting', null]]);
    await b.done();
  });

  it('"Delete all data" while the page script reads the token, from this tab or another: no POST (1.100)', async () => {
    for (const own of [true, false]) {
      let deleted;
      const b = await browser(async (url, init, kept) => {
        if (url.endsWith('/api/antiforgery')) {
          deleted ||= own ? store.resetAll() : Object.assign(kept, { dataGeneration: 'another-tab' });
          await deleted;
        }
        return { status: 200, body: '{"token":"t0k"}' };
      });
      const out = await sendEntries({}, service, ['k1', 'k2']);
      assert.deepEqual([out.sent, out.stop?.key, out.answer.unknown, b.posts().length], [0, 'err.staleData', undefined, 0]);
      assert.equal(b.page.fetched.at(-1).url, `${A}/api/antiforgery`, 'the token was being read');
      if (own) assert.deepEqual(Object.keys(b.kept), ['dataGeneration'], 'nothing written back');
      await b.done();
    }
  });

  it('"Delete all data", at any moment of it, even where no data had a generation yet: the page script posts nothing', async () => {
    const post = { method: 'POST', path: '/api/po-boost/receipts', body: { json: {} }, post: { antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, headers: {} } };
    // `pause`: where the reset waits while the page script goes on: before it removes, once it has, or before it ends.
    for (const pause of [null, 'removing', 'removed', 'ending']) {
      const kept = { settings: { lang: 'fr' } };
      let there;
      let goOn;
      const paused = new Promise((resolve) => { there = resolve; });
      const held = new Promise((resolve) => { goOn = resolve; });
      const at = (step) => { if (step === pause) { there(); return held; } return null; };
      let sets = 0;
      const local = {
        get: async (keys) => structuredClone(keys == null ? kept : Object.fromEntries([keys].flat().filter((k) => k in kept).map((k) => [k, kept[k]]))),
        set: async (items) => { sets += 1; if (sets === 2) await at('ending'); Object.assign(kept, structuredClone(items)); },
        remove: async (keys) => { await at('removing'); for (const key of [keys].flat()) delete kept[key]; },
      };
      globalThis.chrome = { storage: { local, session: { clear: async () => { await at('removed'); } } } };
      await store.adoptGeneration();
      let reset = null;
      const page = await pageScript(A, async (url) => {
        if (pause && url.endsWith('/api/antiforgery')) {
          reset = store.resetAll();
          await paused;
        }
        return { status: 200, body: '{"token":"t0k"}' };
      }, { local });
      const answer = await page.send({ kind: 'svc-fetch', origin: A, req: post, data: null, lock: null });
      assert.deepEqual([page.fetched.map((f) => f.method || 'GET'), answer.locked === true], pause ? [['GET'], true] : [['GET', 'POST'], false], pause || 'no reset');
      goOn();
      await reset;
      if (pause) assert.deepEqual(Object.keys(kept), ['dataGeneration']);
    }
    globalThis.chrome = { storage: { local: { get: async () => ({}) } } };
    await store.adoptGeneration();
    delete globalThis.chrome;
  });

  it('the page script sends nothing once the lock changed, even lifted, or when it cannot be read', async () => {
    const req = { method: 'GET', path: '/api/po-boost/receipt-plan' };
    const asked = async (get, lock) => {
      const page = await pageScript(A, undefined, { local: { get } });
      const answer = await page.send({ kind: 'svc-fetch', origin: A, req, lock });
      return [answer.locked === true, page.fetched.length];
    };
    assert.deepEqual(await asked(async () => ({ dataLock: { generation: 'g2', locked: false } }), 'g2'), [false, 1]);
    assert.deepEqual(await asked(async () => ({ dataLock: { generation: 'g2', locked: false } }), null), [true, 0]);
    assert.deepEqual(await asked(async () => { throw new Error('Extension context invalidated.'); }, null), [true, 0]);
  });
});

describe('a page whose data became another person\'s (1.100)', () => {
  it('takes a request once, though it starts as the request comes; one written meanwhile is not lost', async () => {
    const session = {};
    const ran = [];
    let changed = () => {};
    let reads = 0;
    let goOn;
    const held = new Promise((resolve) => { goOn = resolve; });
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
    const local = { get: async () => ({}), set: async () => {} };
    globalThis.chrome = {
      storage: {
        local,
        session: {
          // What is read is what was there as it was asked; the first two reads end together, later.
          get: async () => { const got = structuredClone(session); reads += 1; if (reads <= 2) await held; return got; },
          set: async (values) => { Object.assign(session, structuredClone(values)); changed({ svcRequest: { newValue: values.svcRequest } }); },
          remove: async () => { delete session.svcRequest; },
          onChanged: { addListener: (fn) => { changed = fn; } },
        },
      },
      tabs: { getCurrent: async () => ({ id: 7 }) }, runtime: { sendMessage: async (msg) => { ran.push(msg.requestId); } },
    };
    await store.adoptGeneration();
    const asked = (id) => ({ svcRequest: { id, action: 'sendResults', service: 'example-a', appTabId: 7, tabId: 3, offer: true, at: Date.now(), mark: { data: null, lock: null } } });
    // As the background hands one over (background.js handOver).
    const handOver = (id) => store.requestTurn(() => store.whileOurs(() => globalThis.chrome.storage.session.set(asked(id))));
    Object.assign(session, asked('rq_sample1'));
    await watchServiceRequests({ config: { org: { services: [] } } });
    changed({ svcRequest: { newValue: session.svcRequest } });
    await settle();
    const newer = handOver('rq_sample2');
    await settle();
    goOn();
    await newer;
    await settle();
    assert.deepEqual(ran, ['rq_sample1', 'rq_sample2'], 'each run once');
    assert.deepEqual(session, {});
    delete globalThis.chrome;
  });

  it('a site allowed or disconnected as they start: nothing of theirs changes, its permission neither, and nothing says it did', async () => {
    const service = { id: 'example-a', origin: A };
    const LOCK = { generation: 'g1', locked: true, name: 'SAMPLE Ben', at: 1 };
    const start = { dataGeneration: 'ada', serviceManifests: { 'example-a': { raw: 'x' }, 'example-b': { raw: 'x' } }, serviceOff: ['example-c'] };
    // `change`: what another page writes, alone, while this one waits for its turn. `refuses`: the browser itself.
    const during = async (act, change = {}, { off = start.serviceOff, refuses = false } = {}) => {
      const kept = structuredClone({ ...start, serviceOff: off });
      const calls = [];
      let allowed = act === disconnectSite;
      globalThis.chrome = {
        storage: { local: {
          get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in kept).map((k) => [k, kept[k]]))),
          set: async (values) => { Object.assign(kept, structuredClone(values)); },
        } },
        permissions: {
          contains: async () => allowed, request: async () => { allowed = true; return true; },
          remove: async () => { if (refuses) throw new Error('required'); calls.push('removed'); allowed = false; return true; },
        },
        runtime: { sendMessage: async (msg) => { calls.push(msg.kind); } }, tabs: { query: async () => [] },
      };
      await store.adoptGeneration();
      let goOn;
      const other = navigator.locks.request('po-boost-data', () => new Promise((resolve) => { goOn = resolve; }));
      const out = act(service).catch((err) => err.name);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      Object.assign(kept, change);
      const before = structuredClone(kept);
      goOn();
      await other;
      const said = await out;
      delete kept.dataLock;
      return { said, calls, same: JSON.stringify(kept) === JSON.stringify({ ...before, dataLock: undefined }), allowed: await siteAllowed(service), kept };
    };
    for (const change of [{ dataLock: LOCK }, { dataGeneration: 'ben' }]) {
      const gone = await during(disconnectSite, change);
      assert.deepEqual([gone.said, gone.calls, gone.same, gone.allowed], ['StaleDataError', [], true, true]);
      const allowing = await during(allowSite, change, { off: ['example-a'] });
      assert.deepEqual([allowing.said, allowing.calls, allowing.same, allowing.allowed], ['StaleDataError', [], true, false], 'off for them: it stays off');
    }
    for (const refuses of [false, true]) {
      const { said, calls, allowed, kept } = await during(disconnectSite, {}, { refuses });
      assert.deepEqual([said, calls, allowed, kept.serviceOff, Object.keys(kept.serviceManifests)],
        [true, [...(refuses ? [] : ['removed']), 'svc-follow'], false, ['example-c', 'example-a'], ['example-b']]);
    }
    const { said, calls, allowed, kept } = await during(allowSite, {}, { off: ['example-a'] });
    assert.deepEqual([said, calls, allowed, kept.serviceOff], [true, ['svc-follow'], true, []]);
    delete globalThis.chrome;
  });

  it('changes nothing of their services, and leaves them the request kept for its tab', async () => {
    const kept = { dataGeneration: 'ada', serviceManifests: { 'example-b': { raw: 'x' } }, serviceOff: ['example-c'] };
    const session = {};
    const asked = { id: 'rq_sample1', action: 'sendResults', service: 'example-a', appTabId: 7, tabId: 3, offer: true };
    const ran = [];
    const area = (data) => ({
      get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))),
      set: async (values) => { Object.assign(data, structuredClone(values)); }, remove: async (keys) => { for (const k of [keys].flat()) delete data[k]; },
    });
    let changed;
    globalThis.chrome = {
      storage: { local: area(kept), session: { ...area(session), onChanged: { addListener: (fn) => { changed = fn; } } } },
      permissions: { remove: async () => true }, tabs: { getCurrent: async () => ({ id: 7 }) }, runtime: { sendMessage: async (msg) => { ran.push(msg.requestId); } },
    };
    const service = { id: 'example-a', origin: A };
    const said = async (data = 'ada') => {
      session.svcRequest = { ...asked, at: Date.now(), mark: { data, lock: null } };
      changed({ svcRequest: { newValue: session.svcRequest } });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      return 'svcRequest' in session;
    };
    await store.adoptGeneration();
    await watchServiceRequests({ config: { org: { services: [] } } });
    assert.equal(await said(), false, 'taken while the data is this page\'s');
    assert.deepEqual([...new Set(ran.splice(0))], ['rq_sample1'], 'and done');
    assert.equal(await said('before'), false, 'one asked on data deleted since: taken');
    assert.deepEqual(ran, [], 'and dropped');
    await confirmManifest(service, { raw: 'y' });
    assert.deepEqual(Object.keys(kept.serviceManifests), ['example-b', 'example-a']);
    kept.dataGeneration = 'ben';
    const before = structuredClone(kept);
    await assert.rejects(confirmManifest(service, { raw: 'z' }), store.StaleDataError);
    await assert.rejects(disconnectSite(service), store.StaleDataError);
    assert.deepEqual(kept, before);
    assert.equal(await said(), true, 'left for the page that opens on their data');
    delete globalThis.chrome;
  });
});
