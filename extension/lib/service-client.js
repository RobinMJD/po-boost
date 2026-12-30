// Working with a service through its own tab (1.75, docs/companion.md), for PO Boost's pages and its popup: the service's
// signed-in tab found, a request made there by PO Boost's page script (service/page.js), the manifest read and compared
// with the one the user confirmed. Every request is checked here (lib/service-protocol.js requestOf) and again by the page
// script; nothing is sent anywhere else.
import {
  requestOf, manifestOf, manifestChanges, answerProblem, answerFrom, LIMITS, pathOf,
} from './service-protocol.js';
import * as store from './store.js';
import { MANIFESTS_KEY, OFF_KEY, TABS_KEY, READY_KEY, READY_EVENT, offOf, originPattern, pageScriptOf } from './service-state.js';

const local = () => globalThis.chrome?.storage?.local;

// Whether PO Boost may work on the service's site (its host permission).
export async function siteAllowed(service) {
  try {
    if (offOf((await local().get(OFF_KEY))?.[OFF_KEY]).includes(service.id)) return false;
    return await globalThis.chrome.permissions.contains({ origins: [originPattern(service.origin)] });
  } catch {
    return false;
  }
}
// Inside a guarded turn (allowSite, disconnectSite): for the data this page opened with only (1.100).
async function setOff(service, off) {
  const now = offOf((await local().get(OFF_KEY).catch(() => ({})))?.[OFF_KEY]).filter((id) => id !== service.id);
  await local().set({ [OFF_KEY]: off ? [...now, service.id] : now });
}
// The browser asked to let PO Boost work on the service's site, as the click that called this allows (no await before).
// A development build's http address of this computer is already allowed (dev/scripts/build-dev.mjs).
// Resolves to whether it is allowed; then the background registers its page script (and the popup), and those of its
// tabs already open get it at once. Another person's data by then: StaleDataError, and nothing is done.
export function allowSite(service) {
  let asked;
  try {
    asked = Promise.resolve(globalThis.chrome.permissions.request({ origins: [originPattern(service.origin)] })).catch(() => false);
  } catch {
    asked = Promise.resolve(false);
  }
  return asked.then(async (ok) => {
    if (!ok) return false;
    await store.whileOurs(() => setOff(service, false).catch(() => {}));
    await globalThis.chrome.runtime.sendMessage({ kind: 'svc-follow' }).catch(() => {});
    await startInOpenTabs(service);
    return true;
  });
}
// PO Boost's page script started at once in the service's tabs already open (registered for later ones by the background).
export async function startInOpenTabs(service) {
  const tabs = await serviceTabs(service);
  for (const tab of tabs) {
    await globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id }, files: pageScriptOf(service).js }).catch(() => {});
  }
}
// The service's site no longer allowed: its page script stops with it (the background unregisters it).
// Its confirmed manifest forgotten too; the results waiting for it stay (sent once it is connected again). All of it in
// one guarded turn (1.100): another person's data by then, StaleDataError and their site, options and permission stay.
export async function disconnectSite(service) {
  await store.whileOurs(async () => {
    await setOff(service, true).catch(() => {});
    await setManifests((all) => { delete all[service.id]; }).catch(() => {});
    try {
      await globalThis.chrome.permissions.remove({ origins: [originPattern(service.origin)] });
    } catch { /* a development build's own address stays allowed: the service is off all the same */ }
  });
  await globalThis.chrome.runtime.sendMessage({ kind: 'svc-follow' }).catch(() => {});
  return true;
}

// What PO Boost knows of the service's tabs (session): the document each said ready in (1.77.1) and the one each said
// hello in, the latest of the two; { [tabId]: { documentId, at } }.
async function documentsOf(service) {
  try {
    const got = await globalThis.chrome.storage.session.get([TABS_KEY, READY_KEY]);
    const out = {};
    for (const rec of [got?.[TABS_KEY], got?.[READY_KEY]]) {
      for (const [id, r] of Object.entries(rec || {})) {
        if (!r || r.service !== service.id || r.origin !== service.origin) continue;
        if (!out[id] || (Number(r.at) || 0) > out[id].at) out[id] = { documentId: typeof r.documentId === 'string' ? r.documentId : null, at: Number(r.at) || 0 };
      }
    }
    return out;
  } catch {
    return {};
  }
}
// Whether `tab` shows the service's own site.
export function tabOn(tab, service) {
  try {
    return !!tab?.url && !!service && new URL(tab.url).origin === service.origin;
  } catch {
    return false;
  }
}
// The service's tabs open (top frames on its origin): the one its page script said ready in last first (1.77.1), then the
// active one, then the latest used.
export async function serviceTabs(service) {
  try {
    const tabs = await globalThis.chrome.tabs.query({ url: originPattern(service.origin) });
    const docs = await documentsOf(service);
    const at = (tab) => docs[tab.id]?.at || 0;
    return tabs.filter((tab) => tabOn(tab, service))
      .sort((a, b) => at(b) - at(a) || Number(b.active) - Number(a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  } catch {
    return [];
  }
}

// Whether PO Boost's page script answers in `tab` for the service's origin.
const answers = (tab, service) => globalThis.chrome.tabs.sendMessage(tab.id, { kind: 'svc-ping' }, { frameId: 0 }).then((a) => a?.origin === service.origin, () => false);
// PO Boost's page script started again in a tab of the service where it does not answer (1.77.1: a tab opened before
// PO Boost was installed, updated or reloaded): the same file, top frame, isolated world, on the service's own origin only,
// then waited for (3 s at most). Resolves to whether it answers.
export async function restartIn(tab, service, { ms = 3000 } = {}) {
  if (!tabOn(tab, service) || !(await siteAllowed(service))) return false;
  try {
    await globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: pageScriptOf(service).js, world: 'ISOLATED' });
  } catch {
    return false;
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await answers(tab, service)) return true;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

// The errors that prove a message never reached a page script: nobody listens there, or the tab is gone. Any other one
// (the channel closed before an answer: the page reloaded, navigated or closed) may come after it was received.
const neverSent = (err) => /receiving end does not exist|no tab with id/i.test(String(err?.message || err));

// POSTs to a service on their way: PO Boost doesn't reload for an update meanwhile (ui/update-prompt.js).
let posting = 0;
export const postsInFlight = () => posting;
export async function viaTab(service, req, options = {}) {
  const post = req?.method === 'POST';
  if (post) posting += 1;
  try {
    return await requestViaTab(service, req, options);
  } finally {
    if (post) posting -= 1;
  }
}

// One request through a tab of the service (`tabId`, else its tabs in turn, the one ready last first):
// { status, etag, json, text, redirected, noTab, unreachable, network, unknown, problem } (problem: lib/service-protocol.js
// answerProblem). No tab of the service: `noTab`. Tabs, but PO Boost's page script answers in none, even started again
// there once (1.77.1): `unreachable` (reloading the tab helps). A POST is sent again only when it never left; when it may
// have, `unknown`: whether the service did it is not known. `locked`: PO Boost's data was locked first, nothing was sent.
async function requestViaTab(service, req, { tabId = null, restartMs = 3000 } = {}) {
  // Whose data the request holds (1.100, lib/store.js), checked right before each time it leaves, and by the page script
  // before each of its own requests: locked, deleted or another person's since, nothing more is sent.
  const from = store.adoptedMark() || await store.readMark().catch(() => store.markOf(null));
  const checked = requestOf(req);
  if (!checked) return { status: 0, refused: true, problem: { key: 'svc.err.refusedLocal' } };
  // A tab given (an offer's, the popup's) is used only when it shows the service's own site (1.75.1): never a request of
  // one service made on another's. Closed since, or not reached: the service's other tabs, if any (1.77.1).
  const given = tabId != null ? await globalThis.chrome.tabs.get(tabId).catch(() => null) : null;
  if (given && !tabOn(given, service)) return { status: 0, refused: true, problem: { key: 'svc.err.otherSite' } };
  const all = await serviceTabs(service);
  const tabs = given ? [given, ...all.filter((tab) => tab.id !== given.id)] : all;
  if (!tabs.length) return { status: 0, noTab: true, problem: { key: 'svc.err.noTab' } };
  const docs = await documentsOf(service);
  // Sent for the service's origin, which the page script checks (1.75.2: the tab may navigate meanwhile), and to the
  // document known there when the browser said it (gone if the tab navigated: then the origin check alone).
  const post = checked.method === 'POST';
  const failed = (err) => (post && !neverSent(err) ? { lost: true } : null);
  const dispatch = async (tab, options) => {
    let sent;
    try {
      sent = await store.whileOurs(() => ({ answer: globalThis.chrome.tabs.sendMessage(tab.id, { kind: 'svc-fetch', origin: service.origin, req: checked, lock: from.lock, data: from.data }, options) }), from);
    } catch (err) {
      if (err instanceof store.StaleDataError) return { locked: true };
      throw err;
    }
    return sent.answer;
  };
  const send = async (tab) => {
    const doc = docs[tab.id]?.documentId || null;
    try {
      return await dispatch(tab, { frameId: 0, ...(doc ? { documentId: doc } : {}) });
    } catch (err) {
      if (!doc || failed(err)) return failed(err);
      try {
        return await dispatch(tab, { frameId: 0 });
      } catch (again) {
        return failed(again);
      }
    }
  };
  for (const pass of ['as is', 'restarted']) {
    for (const tab of tabs) {
      // Its page script started again where it does not answer (once per tab, after every tab was tried as it is).
      if (pass === 'restarted' && ((await answers(tab, service)) || !(await restartIn(tab, service, { ms: restartMs })))) continue;
      const answer = await send(tab);
      if (answer?.lost) return { status: 0, unknown: true, tabId: tab.id, problem: { key: 'svc.err.unknown' } };
      if (!answer || typeof answer !== 'object') continue;
      // Nothing was sent: what waits for the service keeps waiting, for its owner.
      if (answer.locked) return { status: 0, refused: true, locked: true, tabId: tab.id, problem: { key: 'err.staleData' } };
      // The page script says its origin: an answer from any other is not the service's.
      if (!answerFrom(answer, service.origin)) return { status: 0, refused: true, tabId: tab.id, problem: { key: 'svc.err.otherSite' } };
      const out = { ...answer, tabId: tab.id };
      if (typeof answer.text === 'string' && answer.text && /json/i.test(answer.contentType || '')) {
        try {
          out.json = JSON.parse(answer.text);
        } catch { out.json = null; }
      }
      out.problem = answer.refused ? { key: 'svc.err.refusedLocal' } : answer.large ? { key: 'svc.err.large' } : answer.antiforgery ? { key: 'svc.err.antiforgery' } : answerProblem(out);
      return out;
    }
  }
  return { status: 0, unreachable: true, tabId: tabs[0].id, problem: { key: 'svc.err.unreachable' } };
}

// ---------------------------------------------------------------- reaching the service (1.77.1)

// The problems that only need the service's tab, or signing in there: a dialog offers Open {service} (or Reload tab) and
// tries again by itself once the service's tab is ready.
export const REACH_PROBLEMS = Object.freeze(['svc.err.noTab', 'svc.err.unreachable', 'svc.err.signIn']);
export const reachProblem = (problem) => REACH_PROBLEMS.includes(problem?.key);
// The service's tab brought forward, else opened on its home page (its own origin). Resolves to the tab's id.
export async function openService(service) {
  const [tab] = await serviceTabs(service);
  if (tab) {
    await globalThis.chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    if (tab.windowId > 0) await globalThis.chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return tab.id;
  }
  const made = await globalThis.chrome.tabs.create({ url: `${service.origin}/` });
  return made.id;
}
// The service's tab PO Boost could not reach, reloaded (its page script starts with the page).
export async function reloadService(service) {
  const [tab] = await serviceTabs(service);
  if (tab) await globalThis.chrome.tabs.reload(tab.id).catch(() => {});
  return tab?.id ?? null;
}
// `fn()` called each time a tab of the service is ready (its page script started, or its page said hello); returns a
// function that stops it.
export function onServiceReady(service, fn) {
  const listener = (msg) => {
    if (msg && msg.kind === READY_EVENT && msg.service === service.id) fn();
  };
  globalThis.chrome?.runtime?.onMessage?.addListener(listener);
  return () => globalThis.chrome?.runtime?.onMessage?.removeListener(listener);
}

// ---------------------------------------------------------------- the manifest

export async function confirmedManifests() {
  try {
    const v = (await local().get(MANIFESTS_KEY))?.[MANIFESTS_KEY];
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
// The manifest the user confirmed for a service (checked again as read), or null.
export async function confirmedManifest(service) {
  const kept = (await confirmedManifests())[service.id];
  if (!kept?.raw) return null;
  const read = manifestOf(kept.raw);
  return read.manifest ? { manifest: read.manifest, raw: kept.raw, at: kept.at || 0, etag: kept.etag || null } : null;
}
async function setManifests(change) {
  const all = await confirmedManifests();
  change(all);
  await local().set({ [MANIFESTS_KEY]: all });
}
export const confirmManifest = (service, { raw, etag = null }) => store.whileOurs(() => setManifests((all) => { all[service.id] = { raw, etag, at: Date.now() }; }));

// The service's manifest read now through its tab: { manifest (the one read), confirmed (the one in use, or null),
// changes (what a review would show; [] when nothing visible changed), raw, answer } or { problem }. A revision below the
// one confirmed is refused.
export async function readManifest(service, { tabId = null } = {}) {
  const path = pathOf(service.manifest);
  if (!path) return { problem: { key: 'svc.err.refusedLocal' } };
  const kept = await confirmedManifest(service);
  const answer = await viaTab(service, { method: 'GET', path, max: LIMITS.manifest, etag: kept?.etag || null }, { tabId });
  if (answer.problem) return { problem: answer.problem, answer };
  // Not modified since the one confirmed (its ETag): that one, as it is.
  if (answer.status === 304 && kept) return { manifest: kept.manifest, raw: kept.raw, confirmed: kept.manifest, changes: [], first: false, answer, etag: kept.etag, notModified: true };
  const read = manifestOf(answer.text || '');
  if (read.problems) return { problem: read.problems[0], answer };
  if (kept && read.manifest.revision < kept.manifest.revision) return { problem: { key: 'svc.m.older' }, answer };
  const changes = manifestChanges(kept?.manifest || null, read.manifest);
  return { manifest: read.manifest, raw: answer.text, confirmed: kept?.manifest || null, changes, first: !kept, answer, etag: answer.etag || null };
}
