// Connecting to VDoc the way a signed-out VDoc page does: VDoc's own sign-in (Microsoft, `entryUrl`) in a tab of the
// "PO Boost" tab group, in the background (1.44, lib/auth-tab.js), then PO Boost reads VDoc again once a VDoc page has
// loaded there (observed 2026-11-27: on a company device, Microsoft signs the user in without a click and VDoc lands on
// its page within about 2 seconds).
//   - VDoc answers: the tab closes (and PO Boost's tab comes back when the user was taken to it).
//   - Microsoft waits for the user (one of its pages finished loading and nothing follows): the tab is brought forward
//     (`shown`), as only the user can answer; every VDoc page then loaded in it is checked again.
//   - VDoc loads but still refuses, or nothing happens within timeoutMs: more than signing in is needed (`need`:
//     'refused', 'slow', or 'other': signed in there as somebody else). The tab stays where it is and PO Boost says so first, with a way to go there (`visit`).
// A VDoc page loaded in any other tab while VDoc is not readable also triggers a check.
// `start()` resolves with true once VDoc answers, false once the user is needed or the tab closed; with `{ wait: true }`
// it waits for the end: true once VDoc answers, false once the tab is closed.
import { createAuthTabs, idleWatch, AUTH_IDLE_MS } from '../auth-tab.js';

export function createVdocConnect({
  api, vdoc, vdocOrigin, entryUrl, tabs = createAuthTabs({ api }), onChange = () => {}, onConnected = () => {}, log = () => {},
  timeoutMs = 30000, debounceMs = 600, idleMs = AUTH_IDLE_MS,
}) {
  let flow = null;
  let opening = null;
  let otherTimer = null;

  // A VDoc page: not its sign-in hand-offs (/vdoc/navigation/openid-connect-…), which only pass the browser on.
  const isVdocPage = (url) => {
    try {
      const u = new URL(url);
      return u.origin === vdocOrigin && u.pathname.startsWith('/vdoc/') && !u.pathname.startsWith('/vdoc/navigation/openid-connect-');
    } catch {
      return false;
    }
  };
  const view = () => (flow ? { tabId: flow.tabId, shown: flow.shown, need: flow.need } : null);
  const settle = (f, value) => {
    if (f.settled) return;
    f.settled = true;
    f.resolve(value);
  };
  const changed = (f, label) => {
    log({ level: 'info', label: `vdoc connect: ${label}` });
    if (flow === f) onChange(view());
  };

  // A step only the user can take (Microsoft asks something): the tab is brought forward.
  async function show(f) {
    if (flow !== f || f.shown || f.need) return;
    clearTimeout(f.timer);
    f.idle.stop();
    f.shown = true;
    changed(f, 'shown to the user');
    settle(f, false);
    await tabs.show(f.tabId);
  }

  // More than signing in: said in PO Boost first (its tab brought back if the user was taken away from it).
  async function need(f, why) {
    if (flow !== f) return;
    clearTimeout(f.timer);
    f.idle.stop();
    const wasShown = f.shown;
    f.shown = false;
    f.need = why;
    changed(f, `needs the user (${why})`);
    settle(f, false);
    if (wasShown) await tabs.back();
  }

  async function end(f, connected) {
    if (flow !== f) return;
    clearTimeout(f.timer);
    f.idle.stop();
    flow = null;
    onChange(null);
    if (connected) {
      await tabs.close(f.tabId);
      if (f.shown || f.visited) await tabs.back();
    }
    settle(f, connected);
    f.finish(connected);
    if (connected) onConnected();
  }

  // One check at a time per flow; a check that finds VDoc readable ends the flow.
  function check(f) {
    f.queue = f.queue.then(async () => {
      if (flow !== f) return;
      const st = await vdoc.refresh({ force: true, always: true });
      if (flow !== f) return;
      if (st.status === 'ok') await end(f, true);
      else await need(f, st.status === 'other_user' ? 'other' : 'refused');
    }).catch((err) => log({ level: 'warn', label: 'vdoc connect', error: String(err?.message || err) }));
    return f.queue;
  }

  async function start({ wait = false } = {}) {
    if (flow) {
      // Already connecting: the tab rather than another one.
      const f = flow;
      await visit();
      return wait ? f.final : false;
    }
    if (!opening) {
      opening = (async () => {
        const url = await entryUrl();
        const tab = await tabs.open(url);
        const f = { tabId: tab.id, shown: false, need: null, visited: false, settled: false, timer: null, queue: Promise.resolve() };
        f.done = new Promise((resolve) => { f.resolve = resolve; });
        f.final = new Promise((resolve) => { f.finish = resolve; });
        f.idle = idleWatch(() => show(f), idleMs);
        f.timer = setTimeout(() => need(f, 'slow'), timeoutMs);
        flow = f;
        changed(f, 'tab opened');
        return f;
      })().finally(() => { opening = null; });
    }
    const f = await opening;
    return wait ? f.final : f.done;
  }

  function onTabUpdated(tabId, info, tab) {
    if (flow && tabId === flow.tabId) {
      const f = flow;
      if (info?.status === 'loading') f.idle.loading();
      if (info?.status !== 'complete') return;
      // Microsoft's pages (PO Boost cannot read their address) and VDoc's hand-offs may wait for the user.
      if (isVdocPage(tab?.url)) {
        f.idle.stop();
        check(f);
      } else if (!f.need) f.idle.settled();
      return;
    }
    if (info?.status !== 'complete' || !isVdocPage(tab?.url)) return;
    if (vdoc.state.status === 'ok' || vdoc.state.status === 'loading') return;
    clearTimeout(otherTimer);
    otherTimer = setTimeout(async () => {
      const before = vdoc.state.status;
      const st = await vdoc.refresh({ force: true });
      if (st.status === 'ok' && before !== 'ok') onConnected();
    }, debounceMs);
  }

  function onTabRemoved(tabId) {
    if (!flow || flow.tabId !== tabId) return;
    const f = flow;
    clearTimeout(f.timer);
    f.idle.stop();
    flow = null;
    onChange(null);
    settle(f, false);
    f.finish(false);
    vdoc.refresh({ force: true }).then((st) => { if (st.status === 'ok') onConnected(); }, () => {});
  }

  // The user asked to go to the tab (a button of PO Boost's explanation, or Connect again).
  async function visit() {
    const f = flow;
    if (!f) return;
    f.visited = true;
    await tabs.show(f.tabId);
  }

  return {
    start,
    onTabUpdated,
    onTabRemoved,
    visit,
    checkAgain: () => (flow ? check(flow) : Promise.resolve()),
    get state() { return view(); },
    cancel: async () => {
      if (!flow) return;
      const f = flow;
      await tabs.close(f.tabId);
      onTabRemoved(f.tabId);
    },
  };
}
