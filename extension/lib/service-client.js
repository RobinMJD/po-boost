// Working with a service through its own tab (1.75, docs/companion.md), for PO Boost's pages and its popup: the service's
// signed-in tab found, a request made there by PO Boost's page script (service/page.js), the manifest read and compared
// with the one the user confirmed. Every request is checked here (lib/service-protocol.js requestOf) and again by the page
// script; nothing is sent anywhere else.
import {
  requestOf, manifestOf, manifestChanges, answerProblem, answerFrom, LIMITS, pathOf,
} from './service-protocol.js';
import { MANIFESTS_KEY, OFF_KEY, TABS_KEY, offOf, originPattern, pageScriptOf } from './service-state.js';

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
async function setOff(service, off) {
  const now = offOf((await local().get(OFF_KEY).catch(() => ({})))?.[OFF_KEY]).filter((id) => id !== service.id);
  await local().set({ [OFF_KEY]: off ? [...now, service.id] : now }).catch(() => {});
}
// The browser asked to let PO Boost work on the service's site, as the click that called this allows (no await before).
// A development build's http address of this computer is already allowed (dev/scripts/build-dev.mjs).
// Resolves to whether it is allowed; then the background registers its page script (and the popup), and those of its
// tabs already open get it at once.
export function allowSite(service) {
  let asked;
  try {
    asked = Promise.resolve(globalThis.chrome.permissions.request({ origins: [originPattern(service.origin)] })).catch(() => false);
  } catch {
    asked = Promise.resolve(false);
  }
  return asked.then(async (ok) => {
    if (!ok) return false;
    await setOff(service, false);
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
// Its confirmed manifest forgotten too; the results waiting for it stay (sent once it is connected again).
export async function disconnectSite(service) {
  await setOff(service, true);
  await forgetManifest(service).catch(() => {});
  try {
    await globalThis.chrome.permissions.remove({ origins: [originPattern(service.origin)] });
  } catch { /* a development build's own address stays allowed: the service is off all the same */ }
  await globalThis.chrome.runtime.sendMessage({ kind: 'svc-follow' }).catch(() => {});
  return true;
}

// The document of `tabId` that said hello for `service` (lib/service-state.js TABS_KEY), or null.
async function documentOf(tabId, service) {
  try {
    const rec = (await globalThis.chrome.storage.session.get(TABS_KEY))?.[TABS_KEY]?.[tabId];
    return rec && rec.service === service.id && rec.origin === service.origin && typeof rec.documentId === 'string' ? rec.documentId : null;
  } catch {
    return null;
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
// The service's tabs open (top frames on its origin), the active one first.
export async function serviceTabs(service) {
  try {
    const tabs = await globalThis.chrome.tabs.query({ url: originPattern(service.origin) });
    return tabs.filter((tab) => tabOn(tab, service)).sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  } catch {
    return [];
  }
}

// One request through a tab of the service (`tabId`, else its tabs in turn until one has PO Boost's page script):
// { status, etag, json, text, redirected, noTab, network, problem } (problem: lib/service-protocol.js answerProblem).
export async function viaTab(service, req, { tabId = null } = {}) {
  const checked = requestOf(req);
  if (!checked) return { status: 0, refused: true, problem: { key: 'svc.err.refusedLocal' } };
  // A tab given (an offer's, the popup's) is used only when it shows the service's own site (1.75.1): never a request of
  // one service made on another's. Closed since: the service's other tabs, if any.
  let tabs;
  const given = tabId != null ? await globalThis.chrome.tabs.get(tabId).catch(() => null) : null;
  if (given && !tabOn(given, service)) return { status: 0, refused: true, problem: { key: 'svc.err.otherSite' } };
  if (given) tabs = [given];
  else tabs = await serviceTabs(service);
  for (const tab of tabs) {
    // Sent for the service's origin, which the page script checks (1.75.2: the tab may navigate meanwhile), and to the
    // document that said hello when known (it is gone if the tab navigated: then the origin check alone).
    const msg = { kind: 'svc-fetch', origin: service.origin, req: checked };
    const doc = await documentOf(tab.id, service);
    let answer;
    try {
      answer = await globalThis.chrome.tabs.sendMessage(tab.id, msg, { frameId: 0, ...(doc ? { documentId: doc } : {}) });
    } catch {
      if (!doc) continue;
      try {
        answer = await globalThis.chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
      } catch {
        continue;
      }
    }
    if (!answer || typeof answer !== 'object') continue;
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
  return { status: 0, noTab: true, problem: { key: 'svc.err.noTab' } };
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
export async function confirmManifest(service, { raw, etag = null }) {
  const all = await confirmedManifests();
  all[service.id] = { raw, etag, at: Date.now() };
  await local().set({ [MANIFESTS_KEY]: all });
}
export async function forgetManifest(service) {
  const all = await confirmedManifests();
  delete all[service.id];
  await local().set({ [MANIFESTS_KEY]: all });
}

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
