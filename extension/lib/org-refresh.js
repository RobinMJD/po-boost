// The settings kept up to date from their links (1.96): every link in use read again every 6 hours, at browser start when
// that is due, after an update of PO Boost, and when asked. Used by the service worker (on time) and by PO Boost's pages
// (Refresh now, a key typed in, the review), one at a time.
//
// What was read replaces the layer it came from (lib/org-merge.js) and nothing else. It applies by itself, unless it
// changes the sites PO Boost connects to or what it shares with them: then nothing of that link applies until the user
// has seen it. A file that is not signed any more, or older than the one in use, never applies by itself either, nor does
// one that changed without a higher revision; and a new link on another site is read only once the user agreed (1.98).
//
// A link's own record (LINKS_KEY) is kept apart from the settings, because it holds the key that opens its files: the
// settings are exported, synced and shown, that record is not; its keys go to the browser's sync only if the user turns
// that on, on an approved work account (1.99, lib/sync-link.js).
import {
  ORG_KEY, parseOrgSettings, exportOrgSettings, storedOrgSettings, settingsLinkOf, sameFile, orgOrigins,
} from './org-config.js';
import { parseOrgAddition, composeOrg, layersOf, linkSources, sensitiveOrgChanges, sameSettings } from './org-merge.js';
import { serviceChanges } from './services.js';
import { MAX_SEALED_BYTES, readUserKey, sealedOf, openSealed } from './org-envelope.js';
import { cappedText } from './talentia/http.js';
import { patternOf } from './host-access.js';
import { connectedServices } from './service-state.js';
import { readPolicy, adoptedLink } from './org-policy.js';
import { originOf } from './waiting.js';

// The layers the settings in use are made of (1.74): each source's settings.
export const LAYERS_KEY = 'orgLayers';
export const LINKS_KEY = 'orgLinks';
// The organization's settings while the demo takes their place (1.98): { [ORG_KEY], [LAYERS_KEY], [LINKS_KEY] } as they were.
export const BEFORE_DEMO_KEY = 'orgBeforeDemo';
export const REFRESH_ALARM = 'org-refresh';
export const REFRESH_MS = 6 * 3600e3;
// The network was not there: tried again sooner.
export const RETRY_MS = 30 * 60e3;
export const ORG_LOCK = 'po-boost-org-settings';
const LOAD_TIMEOUT_MS = 15000;
// How many new links are followed in one go.
const MAX_MOVES = 3;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isoOf = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');
const NEEDS = ['key', 'site', 'confirm'];

// ---------------------------------------------------------------- reading

// Whole settings read (a file's, a link's, pasted, typed in): { raw } as a settings file holds them, or { problems }. Those
// that name no Talentia (only services, say) are said to be added on top.
export function parseBase(content, { insecure = false } = {}) {
  const read = parseOrgSettings(content, { insecure });
  if (read.settings) return { raw: exportOrgSettings(read.settings), ...(read.updates ? { updates: read.updates } : {}) };
  const part = parseOrgAddition(content, { insecure });
  if (part.raw && part.raw.talentia == null) return { problems: [{ key: 'org.err.partialBase' }] };
  return read;
}

// A settings file's text, clear or encrypted: { raw, updates?, signed, key? } (`key`: the text of the one that opened it)
// or { problems, need?, text? } (`need` 'key': it is encrypted, for none of `keys`; `text`: to open it once a key is known). `role`:
// 'base' (whole settings), 'added' (settings to add on top), or 'any' (whole, else to add), said back as `role`; whole ones then come
// with `addition`, the same as settings to add.
export async function readContent(text, { keys = [], role = 'base', insecure = false } = {}) {
  const parse = (content) => {
    if (role === 'added') return { ...parseOrgAddition(content, { insecure }), role };
    const whole = parseBase(content, { insecure });
    if (role !== 'any' || !(whole.raw || whole.problems[0].key === 'org.err.partialBase')) return { ...whole, role: 'base' };
    const part = parseOrgAddition(content, { insecure });
    return whole.raw ? { ...whole, role: 'base', addition: part.raw || null } : { ...part, role: 'added' };
  };
  const sealed = sealedOf(text);
  if (!sealed) return { ...parse(text), signed: false };
  if (sealed.problem) return { problems: [sealed.problem] };
  const known = (await Promise.all(keys.map((k) => readUserKey(k)))).map((x) => x.key).filter(Boolean);
  const opened = await openSealed(sealed.envelope, known);
  if (opened.otherKey) return { problems: [opened.problem], need: 'key', text };
  if (opened.problem) return { problems: [opened.problem] };
  return { ...parse(opened.text), signed: true, key: known.find((k) => k.id === opened.id).text };
}

// A link's text: { text } or { problems, offline? }. Sent with the user's own session there (an intranet page), never past
// a redirect: its target could be any page (1.64.4). 'manual' rather than 'error', to say so. The timeout covers the body
// too, read up to the largest settings only (1.81).
async function fetchText(url, doFetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LOAD_TIMEOUT_MS);
  try {
    const res = await doFetch(url.toString(), { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: ctrl.signal });
    if (res.type === 'opaqueredirect' || res.redirected || (res.url && new URL(res.url).origin !== url.origin)) return { problems: [{ key: 'org.err.urlRedirect' }] };
    if ([401, 403].includes(res.status)) return { problems: [{ key: 'org.err.signIn', params: { status: res.status } }] };
    if (!res.ok) return { problems: [{ key: 'org.err.fetch', params: { status: res.status } }] };
    const text = await cappedText(res, MAX_SEALED_BYTES);
    return text == null ? { problems: [{ key: 'org.err.tooLarge' }] } : { text };
  } catch {
    return { problems: [{ key: 'org.err.fetchNet' }], offline: true };
  } finally {
    clearTimeout(timer);
  }
}

// The settings at a link PO Boost may already reach (`env.allowed`): readContent's answer, with `url`; or { problems, need }
// (`need` 'site': the browser has not let PO Boost reach it).
export async function readUrl(raw, { keys = [], role = 'base' } = {}, env) {
  const { url, problem } = settingsLinkOf(raw, { insecure: env.insecure });
  if (problem) return { problems: [problem] };
  if (!(await env.allowed(url))) return { problems: [{ key: 'org.err.linkSite', params: { host: url.host } }], need: 'site' };
  const got = await fetchText(url, env.fetch);
  if (got.problems) return got;
  return { ...(await readContent(got.text, { keys, role, insecure: env.insecure })), url: url.toString() };
}

// ---------------------------------------------------------------- the links' records

// { version, nextAt, links: { [url]: record }, left, policy }. `left`: a site PO Boost has no more use for since a link moved,
// for a page to let go (the service worker only checks access). `policy`: the link IT gave, once used (lib/org-policy.js). A record: `keys`, those that open its files (the one in use, then the next
// one the settings gave); `signed`, whether a signed file was read there; `loadedAt`, when its settings were last put in
// use, or found to be those in use; `checkedAt`, when it was last tried; `problem` ({ key, params }) and `need` (what only
// the user can do: 'key', 'site', 'confirm'); `move`, the new link the settings gave, not used yet; `by`, the version of PO Boost
// that last put its settings in use.
export function linksOf(value) {
  const out = {
    version: typeof value?.version === 'string' ? value.version : '', nextAt: Number.isFinite(value?.nextAt) ? value.nextAt : 0, links: {}, left: value?.left === true,
    policy: typeof value?.policy === 'string' ? value.policy : '',
  };
  for (const [url, r] of Object.entries(isMap(value?.links) ? value.links : {})) if (isMap(r)) out.links[url] = recordOf(r);
  return out;
}
export function recordOf(r) {
  return {
    keys: Array.isArray(r?.keys) ? r.keys.filter((k) => typeof k === 'string').slice(0, 2) : [], signed: r?.signed === true, loadedAt: isoOf(r?.loadedAt), checkedAt: isoOf(r?.checkedAt),
    problem: isMap(r?.problem) && typeof r.problem.key === 'string' ? { key: r.problem.key, params: isMap(r.problem.params) ? r.problem.params : {} } : null,
    need: NEEDS.includes(r?.need) ? r.need : '', move: typeof r?.move === 'string' ? r.move : '', by: typeof r?.by === 'string' ? r.by : '',
  };
}

// The record of a link whose settings were just read (`read`: readUrl's) and are put in use. `known`: the one it had, whose
// keys are kept.
export const loadedRecord = (read, { known = null, at = new Date().toISOString() } = {}) => recordOf({ keys: keysAfter(known?.keys || [], read), signed: read.signed, loadedAt: at, checkedAt: at });

// What is known of a link among `links`, by url: its own record, else that of the link to the same file it replaces.
export const recordFor = (links, url) => links[url] || links[Object.keys(links).find((x) => sameFile(x, url))] || null;

// The keys kept once a file was read: the one that opened it, and the next one it gives (else the next one known, until it
// opens a file itself). A clear file changes none.
function keysAfter(keys, read) {
  if (!read.key) return keys;
  const next = read.updates?.nextKey || (keys[0] === read.key ? keys[1] : '');
  return next && next !== read.key ? [read.key, next] : [read.key];
}

// What a page may say of a link: everything but its keys.
export const publicRecord = ({ keys, ...rest }) => ({ ...rest, hasKey: keys.length > 0 });

// The links settings were made of, those saved before 1.74 (which name one source) included.
export const linksUsed = (settings) => (settings?.sources?.length ? linkSources(settings) : layersOf(settings, null).map((l) => l.source).filter((s) => s.kind === 'link' && s.url));

export const refreshDue = (state, version, now) => state.version !== version || now >= state.nextAt || state.nextAt - now > REFRESH_MS;

// ---------------------------------------------------------------- one refresh

// Why settings read do not apply by themselves: { key, params }, or null. Never signed any more, or older than those in use.
function refusal(read, signed, current) {
  if (signed && !read.signed) return { key: 'org.err.unsigned' };
  const was = current?.revision;
  if (was != null && (read.raw.revision ?? -1) < was) return { key: 'org.err.older', params: { current: was, revision: read.raw.revision ?? '–' } };
  return null;
}

// Whether `next` keeps every value of `was`, at most adding some: a file read by a newer PO Boost, which knows more of it.
function keeps(was, next) {
  if (!was || !next || typeof was !== 'object' || typeof next !== 'object') return was === next;
  if (Array.isArray(was) !== Array.isArray(next) || (Array.isArray(was) && was.length !== next.length)) return false;
  return Object.keys(was).every((k) => Object.hasOwn(next, k) && keeps(was[k], next[k]));
}

// Settings that changed though their revision did not (1.98), or signed ones without any: which are the newer ones cannot
// be told, so an older file put back at the link could be them. `known`: the link's record; `was`: the layer in use.
function sameRevision(read, was, known, version) {
  if ((read.raw.revision ?? null) !== (was.revision ?? null) || (read.raw.revision == null && !read.signed)) return false;
  return known?.by === version ? JSON.stringify(read.raw) !== JSON.stringify(was) : !keeps(was, read.raw);
}

// One link read again, then the new links it gives, one after the other: { url, read, record } (`read` null when nothing
// there may be used). Of a new link, only a file that could be read counts: until then the present one stays in use.
// `key`: one just typed in, kept only once it opened a file; `policy`: what IT gave (lib/org-policy.js): its key is tried last, and
// its link too when it is this one renewed. `moves`: the new links the user agreed to; one on any other site waits (1.98).
async function followLink(layer, record, env, { older = false, key = '', policy = null, moves = [] } = {}) {
  const agreed = [layer.source.url, ...moves].map(originOf);
  const role = layer.source.role;
  const seen = new Set();
  const out = { url: layer.source.url, read: null, record: { ...record, checkedAt: new Date(env.now()).toISOString(), problem: null, need: '', move: '' }, offline: false };
  const r = out.record;
  let current = layer.raw;
  const step = async (url) => {
    seen.add(url);
    const read = await readUrl(url, { keys: [key, ...r.keys, policy?.key].filter(Boolean), role }, env);
    const problem = read.problems?.[0] || refusal(read, r.signed, older ? null : current);
    if (problem) return { problem: { key: problem.key, params: problem.params || {} }, need: read.need || '', offline: !!read.offline };
    r.keys = keysAfter(r.keys, read);
    r.signed ||= read.signed;
    r.move = '';
    current = read.raw;
    Object.assign(out, { url, read });
    return { next: read.updates?.link || '' };
  };
  const first = await step(layer.source.url);
  let last = first;
  const follow = async (start) => {
    let target = start;
    for (let i = 0; i < MAX_MOVES && target && !seen.has(target); i += 1) {
      if (!agreed.includes(originOf(target))) {
        r.move = target;
        last = { problem: { key: 'org.err.newSite', params: { host: new URL(target).host } }, need: 'site' };
        return;
      }
      const got = await step(target);
      if (got.problem) {
        r.move = target;
        // Another link to the file just read (an access that ran out, or not begun yet) is nothing to say.
        if (!(out.read && sameFile(target, out.url)) && (!first.problem || got.need)) last = got;
        return;
      }
      last = got;
      target = got.next;
    }
  };
  // The present link no longer answers: the new one it gave before is tried all the same, then the one IT gave for the same file.
  await follow(first.problem ? record.move : first.next);
  if (!out.read && role === 'base' && sameFile(policy?.link, layer.source.url)) {
    const { move } = r;
    await follow(policy.link);
    if (!out.read) r.move = move;
  }
  if (last.problem) Object.assign(r, { problem: last.problem, need: last.need });
  out.offline = !!last.offline;
  return out;
}

export const sensitiveChanges = (before, after) => sensitiveOrgChanges(before, after).length > 0 || serviceChanges(before, after).some((c) => c.sensitive);

// Every link of `org` read again. `hold`: what changes the sites used, or what is shared with them, is left out and its
// link marked 'confirm', as are settings changed without a higher revision; else (the review) it is part of the result, as
// are older settings. `moves`: the links on other sites the user agreed to. Resolves to { settings, layers,
// records, reads: [{ source, record }], changed, offline } or { problems }.
export async function readLinks({ org, layers, state, env, hold = true, key = null, moves = [] }) {
  let list = layers;
  let settings = org;
  const records = {};
  const reads = [];
  let offline = false;
  const policy = await env.policy?.();
  const all = await Promise.all(layers.map((layer) => (layer.source.kind === 'link' && layer.source.url
    ? followLink(layer, state.links[layer.source.url] || recordOf(null), env, { older: !hold, key: key?.url === layer.source.url ? key.text : '', policy, moves }) : null)));
  for (const [i, got] of all.entries()) {
    if (!got) continue;
    const { record } = got;
    let { url } = layers[i].source;
    offline ||= got.offline;
    if (got.read) {
      const moved = got.url !== url;
      const same = !moved && JSON.stringify(got.read.raw) === JSON.stringify(layers[i].raw);
      const source = { ...layers[i].source, at: record.checkedAt, ...(moved ? { url: got.url, label: new URL(got.url).host } : {}) };
      const next = list.map((l, j) => (j === i ? { source, raw: got.read.raw } : l));
      const made = same ? { settings } : composeOrg(next, { insecure: env.insecure });
      const waits = !hold || same || made.problems ? '' : sensitiveChanges(settings, made.settings) ? 'org.err.confirm'
        : sameRevision(got.read, layers[i].raw, state.links[url], env.version) && !sameSettings(made.settings, settings) ? 'org.err.sameRevision' : '';
      if (made.problems || waits) {
        Object.assign(record, made.problems ? { problem: { key: made.problems[0].key, params: made.problems[0].params || {} }, need: '' } : { problem: { key: waits, params: {} }, need: 'confirm' });
        if (moved) record.move = got.url;
      } else {
        record.loadedAt = record.checkedAt;
        record.by = env.version;
        if (!same) {
          list = next;
          settings = made.settings;
          url = got.url;
        }
      }
    }
    records[url] = record;
    reads.push({ source: list[i].source, record });
  }
  return { settings, layers: list, records, reads, changed: list !== layers, offline };
}

// ---------------------------------------------------------------- in the browser

// `area`: chrome.storage.local; `permissions`: { contains }, chrome.permissions'; `managed`: chrome.storage.managed; `version`: PO Boost's
// own. `run()` resolves to { none } (no link in use), { skipped } (not due), or readLinks' answer, with `applied` (what PO Boost does changed). `key`:
// { url, text }, one just typed in for that link. `moves`: as readLinks'.
export function createOrgRefresh({ area, permissions, managed = null, version, insecure = false, fetch = (...args) => globalThis.fetch(...args), locks = globalThis.navigator?.locks, now = Date.now }) {
  const env = {
    insecure, fetch, now, version,
    policy: () => readPolicy(managed, { insecure }),
    allowed: async (url) => (insecure && url.protocol === 'http:') || (await permissions?.contains({ origins: [patternOf(url.origin)] }).catch(() => false)) === true,
  };
  const inTurn = (work) => (locks ? locks.request(ORG_LOCK, work) : work());

  async function load() {
    const stored = await area.get([ORG_KEY, LAYERS_KEY, LINKS_KEY]);
    const org = storedOrgSettings(stored[ORG_KEY], { insecure });
    return { org, stored, state: linksOf(stored[LINKS_KEY]), layers: org && !org.demo ? layersOf(org, stored[LAYERS_KEY]) : [] };
  }

  async function once({ force, key, moves }) {
    const { org, stored, state, layers } = await load();
    if (!org || org.demo || !linksUsed(org).length) return { none: true };
    if (!force && !refreshDue(state, version, now())) return { skipped: true, nextAt: state.nextAt };
    const result = await readLinks({ org, layers, state, env, key, moves });
    const nextAt = now() + (result.offline ? RETRY_MS : REFRESH_MS);
    // Other settings saved meanwhile (another part of PO Boost, without this lock): read again on them.
    const again = await area.get([ORG_KEY, LAYERS_KEY]);
    if (JSON.stringify([again[ORG_KEY], again[LAYERS_KEY]]) !== JSON.stringify([stored[ORG_KEY], stored[LAYERS_KEY]])) return null;
    await area.set({
      ...(result.changed ? { [ORG_KEY]: result.settings, [LAYERS_KEY]: result.layers } : {}),
      [LINKS_KEY]: {
        version, nextAt, links: result.records, left: state.left || linkOrigins(org).some((o) => !originsInUse(result.settings).includes(o)),
        policy: adoptedLink(org, await env.policy(), state.policy),
      },
    });
    return { ...result, nextAt, applied: result.changed && !sameSettings(result.settings, org) };
  }

  return {
    env, inTurn,
    run: ({ force = false, key = null, moves = [] } = {}) => inTurn(async () => (await once({ force, key, moves })) || (await once({ force, key, moves })) || { skipped: true, nextAt: now() + RETRY_MS }),
    // The same, nothing saved: for the review of what only the user may accept. `read` false: the settings in use alone.
    async preview({ read = true, moves = [] } = {}) {
      const { org, state, layers } = await load();
      if (org && !org.demo && !read) return { org, layers, records: state.links, reads: [] };
      return org && !org.demo ? { org, ...(await readLinks({ org, layers, state, env, hold: false, moves })) } : { none: true };
    },
    // When the next one is due (ms), or null without a link in use.
    async nextAt() {
      const { org, state } = await load();
      if (!org || org.demo || !linksUsed(org).length) return null;
      return refreshDue(state, version, now()) ? now() : state.nextAt;
    },
  };
}

// The links' records once settings are saved by the user (views/setup.js): those of the links still used, with `added` (by
// url) for those just read. `renamed`: links that followed a service to its new site ([{ from, to }]). `policy`: the link IT gave
// when other main settings use it, '' when they do not; without it, as it was.
export function linksAfter(stored, settings, { added = {}, renamed = [], version = '', now = Date.now(), policy = null } = {}) {
  const state = linksOf(stored);
  for (const { from, to } of renamed) if (state.links[from]) state.links[to] = state.links[from];
  const links = {};
  for (const { url } of linksUsed(settings)) if (added[url] || state.links[url]) links[url] = added[url] ? { ...added[url], by: version } : state.links[url];
  return { version, nextAt: now + REFRESH_MS, links, policy: policy ?? state.policy };
}

// The sites of the links in use, and every site settings need (lib/host-access.js): Talentia's, VDoc's, the services' the
// user allowed, and the links', to be read again.
export const linkOrigins = (settings) => [...new Set(linksUsed(settings).map((s) => settingsLinkOf(s.url, { insecure: true }).url?.origin).filter(Boolean))];
export const originsInUse = (settings) => [...new Set([...orgOrigins(settings), ...connectedServices(settings).map((x) => x.origin), ...linkOrigins(settings)])];
