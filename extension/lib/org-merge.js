// Organization settings in layers (1.74, docs/organization-settings.md), without UI: settings a file, a link or pasted text
// add on top of those in use (a service's settings on the organization's, for example), merged by fixed rules, the result
// checked as strictly as any settings (lib/org-config.js parseOrgSettings), each value remembering which source set it.
//
// The rules, in order of the layers (the base first, then each addition):
//   - `name`, `revision`, `invoiceLinks` (1.81), `contact` (1.96): replaced as a whole when the addition sets them;
//   - `articleGuide` (1.88): replaced as a whole when the addition sets it: a mapping is one version its controllers
//     publish, never rows of two versions mixed;
//   - `attributes` (1.97): replaced as a whole when the addition sets it: one common list, never two mixed;
//   - `talentia`, `vdoc`, `receipts`: field by field, only the fields the addition sets (`vdoc.labels`, 1.81, replaced as
//     a whole);
//   - `budgets` (1.80): field by field at its first level (`lineRef`, `vdoc`, each replaced as a whole);
//   - `companion`: field by field at its first level (`protocol`, `name`, `url`, `apiBase`, `auth`, `features`, `scope`,
//     each replaced as a whole);
//   - `lineLists`: by their key (company, nature, field, category, subcategory), the addition's replacing the same key;
//   - `services`: by `id`, the addition's replacing the same service as a whole, new ones added after;
//   - anything else: ignored.
// An addition may be partial (only `services`, say); a base never is (it must name Talentia).
import {
  ORG_FORMAT, ORG_VERSION, MAX_ORG_BYTES, parseOrgSettings, exportOrgSettings, SOURCE_KINDS, sourceRecordOf, updatesOf, sameFile,
} from './org-config.js';
import { companionAlias, servicesOf } from './services.js';

// How many sources settings may be made of (the base and its additions).
export const MAX_SOURCES = 10;
const SECTIONS = ['name', 'revision', 'talentia', 'vdoc', 'receipts', 'companion', 'lineLists', 'services', 'budgets', 'invoiceLinks', 'articleGuide', 'attributes', 'contact'];
const FIELD_SECTIONS = ['talentia', 'vdoc', 'receipts', 'companion', 'budgets'];
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const given = (v) => v !== undefined && v !== null;

// An address as compared (its origin, lower case), or '' when it is not one.
const originKey = (v) => { try { return typeof v === 'string' && v ? new URL(v.trim()).origin.toLowerCase() : ''; } catch { return ''; } };

// A starter list's key: two lists of the same key are the same list.
export const listKey = (l) => [l?.company, l?.nature, l?.field, l?.category || '', l?.subcategory || ''].map((v) => String(v ?? '').trim()).join('|');

// Settings to add on top (a file, a link, pasted text): JSON text or its object. Resolves to { raw } (only the sections PO
// Boost knows, each of the right kind: checked fully once merged), with { updates } when it gives some (1.96), or { problems } (i18n keys, as parseOrgSettings's).
export function parseOrgAddition(input, { insecure = false } = {}) {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > MAX_ORG_BYTES) return { problems: [{ key: 'org.err.tooLarge' }] };
    try {
      raw = JSON.parse(input.replace(/^\ufeff/, ''));
    } catch {
      return { problems: [{ key: 'org.err.json' }] };
    }
  }
  if (!isMap(raw)) return { problems: [{ key: 'org.err.notSettings' }] };
  if (raw.format != null && raw.format !== ORG_FORMAT) return { problems: [{ key: 'org.err.notSettings' }] };
  if (raw.version != null && (!Number.isInteger(raw.version) || raw.version > ORG_VERSION || raw.version < 1)) return { problems: [{ key: 'org.err.version' }] };
  // As in a whole file: these sections need format 2.
  if (raw.companion != null && raw.version !== 2) return { problems: [{ key: 'org.err.companionVersion', path: 'version' }] };
  if (raw.receipts != null && raw.version !== 2) return { problems: [{ key: 'org.err.receiptsVersion', path: 'version' }] };
  if (raw.services != null && raw.version !== 2) return { problems: [{ key: 'org.err.servicesVersion', path: 'version' }] };
  if (raw.budgets != null && raw.version !== 2) return { problems: [{ key: 'org.err.budgetsVersion', path: 'version' }] };
  if (raw.invoiceLinks != null && raw.version !== 2) return { problems: [{ key: 'org.err.invoiceLinksVersion', path: 'version' }] };
  if (raw.articleGuide != null && raw.version !== 2) return { problems: [{ key: 'org.err.articleGuideVersion', path: 'version' }] };
  if (raw.attributes != null && raw.version !== 2) return { problems: [{ key: 'org.err.attributesVersion', path: 'version' }] };
  const problems = [];
  const kinds = {
    talentia: 'org.err.talentiaUrl', vdoc: 'org.err.vdoc', receipts: 'org.err.receipts', companion: 'org.err.companion', budgets: 'org.err.budgets',
    articleGuide: 'org.err.articleGuide', attributes: 'org.err.attributes',
  };
  for (const [section, key] of Object.entries(kinds)) if (raw[section] != null && !isMap(raw[section])) problems.push({ key, path: section });
  if (raw.lineLists != null && !Array.isArray(raw.lineLists)) problems.push({ key: 'org.err.lists', path: 'lineLists' });
  if (raw.invoiceLinks != null && !Array.isArray(raw.invoiceLinks)) problems.push({ key: 'org.err.invoiceLinks', path: 'invoiceLinks', params: { max: 5 } });
  if (raw.services != null && !Array.isArray(raw.services)) problems.push({ key: 'org.err.services', path: 'services', params: { max: 10 } });
  if (Array.isArray(raw.services) && raw.services.some((s) => !isMap(s) || typeof s.id !== 'string')) problems.push({ key: 'org.err.serviceId', path: 'services' });
  const updates = updatesOf(raw.updates, problems, { insecure });
  if (problems.length) return { problems };
  const out = { format: ORG_FORMAT, version: raw.version ?? 1 };
  for (const section of SECTIONS) if (given(raw[section])) out[section] = raw[section];
  if (!SECTIONS.some((s) => s in out)) return { problems: [{ key: 'org.err.addEmpty' }] };
  return { raw: out, ...(updates ? { updates } : {}) };
}

// `base` (whole settings, as a file holds them) with `added` on top, by the rules above; `who` the addition's source id,
// `from` the base's value sources ({ 'talentia.url': id, 'services.x': id, … }), updated. Pure: neither input changes.
export function mergeOrgRaw(base, added, { who = null, from = null } = {}) {
  const out = structuredClone(base);
  const sources = { ...(from || {}) };
  const mark = (key) => { if (who) sources[key] = who; };
  out.format = ORG_FORMAT;
  out.version = Math.max(Number(base.version) || 1, Number(added.version) || 1);
  for (const section of ['name', 'revision', 'invoiceLinks', 'articleGuide', 'attributes', 'contact']) {
    if (given(added[section])) { out[section] = structuredClone(added[section]); mark(section); }
  }
  for (const section of FIELD_SECTIONS) {
    const a = added[section];
    if (!isMap(a)) continue;
    const into = isMap(out[section]) ? { ...out[section] } : {};
    for (const [field, value] of Object.entries(a)) {
      if (!given(value)) continue;
      into[field] = structuredClone(value);
      mark(`${section}.${field}`);
    }
    out[section] = into;
  }
  if (Array.isArray(added.lineLists)) {
    const lists = Array.isArray(out.lineLists) ? [...out.lineLists] : [];
    const at = new Map(lists.map((l, i) => [listKey(l), i]));
    for (const l of added.lineLists) {
      const key = listKey(l);
      if (at.has(key)) lists[at.get(key)] = structuredClone(l);
      else { at.set(key, lists.length); lists.push(structuredClone(l)); }
      mark(`lineLists.${key}`);
    }
    out.lineLists = lists;
  }
  // A service is the same by its id, or by its address (1.74: never two entries for one service); the last added wins,
  // in place, its value sources moving to it.
  const replaced = [];
  if (Array.isArray(added.services)) {
    const list = Array.isArray(out.services) ? [...out.services] : [];
    for (const s of added.services) {
      const origin = originKey(s?.origin);
      const i = list.findIndex((x) => x?.id === s.id || (origin && originKey(x?.origin) === origin));
      if (i >= 0) {
        if (list[i].id !== s.id) {
          replaced.push({ id: list[i].id, by: s.id });
          delete sources[`services.${list[i].id}`];
        }
        list[i] = structuredClone(s);
      } else list.push(structuredClone(s));
      mark(`services.${s.id}`);
    }
    out.services = list;
  }
  return { raw: out, sources, replaced };
}

// What a base sets, as value sources: each section's fields, each list, each service, all `who`'s.
function baseSources(raw, who) {
  const out = {};
  for (const section of ['name', 'revision', 'articleGuide', 'attributes', 'contact']) if (given(raw[section]) && raw[section] !== '') out[section] = who;
  for (const section of FIELD_SECTIONS) if (isMap(raw[section])) for (const [f, v] of Object.entries(raw[section])) if (given(v)) out[`${section}.${f}`] = who;
  for (const l of Array.isArray(raw.lineLists) ? raw.lineLists : []) out[`lineLists.${listKey(l)}`] = who;
  for (const s of Array.isArray(raw.services) ? raw.services : []) if (s?.id) out[`services.${s.id}`] = who;
  return out;
}

// Settings made of `layers` ([{ source: { id, kind, label, url, role, at }, raw }], the base first): merged, checked as
// any settings, with `sources` (each layer's source) and `valueSources` (which source set each value). Resolves to
// { settings } or { problems }.
export function composeOrg(layers, { insecure = false } = {}) {
  if (!layers?.length || layers[0].source?.role !== 'base') return { problems: [{ key: 'org.err.noBase' }] };
  if (layers.length > MAX_SOURCES) return { problems: [{ key: 'org.err.tooManySources', params: { max: MAX_SOURCES } }] };
  let raw = structuredClone(layers[0].raw);
  let from = baseSources(raw, layers[0].source.id);
  for (const layer of layers.slice(1)) ({ raw, sources: from } = mergeOrgRaw(raw, layer.raw, { who: layer.source.id, from }));
  const base = layers[0].source;
  const result = parseOrgSettings(raw, { source: { kind: base.kind === 'link' ? 'url' : base.kind, label: base.label, url: base.url, at: base.at }, insecure });
  if (result.problems) {
    // A base without Talentia (only services, say): settings to add on top, not to start from.
    if (layers.length === 1 && !isMap(raw.talentia) && result.problems.some((p) => p.path === 'talentia.url')) return { problems: [{ key: 'org.err.partialBase' }] };
    return result;
  }
  // Only the values kept (a service refused never is: the whole settings are refused then).
  return { settings: { ...result.settings, sources: layers.map((l) => sourceRecordOf(l.source)), valueSources: from } };
}

// A source's record: `kind` file, link, paste, manual or demo; `role` base or added.
export function newSource(kind, { label = '', url = '', service = '', role = 'base', id = null, at = new Date().toISOString() } = {}) {
  return sourceRecordOf({ id: id || (role === 'base' ? 'base' : 'add-1'), kind: SOURCE_KINDS.includes(kind) ? kind : 'manual', label, url: kind === 'link' || kind === 'service' ? url : '', service, role, at });
}

// The layers of settings in use: those stored with them, or (settings saved before 1.74's layers, or without them) the
// settings themselves as their one base.
export function layersOf(settings, stored) {
  if (!settings) return [];
  const list = Array.isArray(stored) ? stored.filter((l) => isMap(l?.source) && isMap(l?.raw)) : [];
  const ids = (settings.sources || []).map((s) => s.id);
  if (list.length && list[0].source.role === 'base' && list.length === ids.length && list.every((l, i) => l.source.id === ids[i])) {
    return list.map((l) => ({ source: sourceRecordOf(l.source), raw: l.raw }));
  }
  const s = settings.source || {};
  const kind = s.kind === 'url' ? 'link' : s.kind;
  return [{ source: newSource(kind, { label: s.label, url: s.url, at: s.at }), raw: exportOrgSettings(settings) }];
}

// `layers` with `layer` added on top (a link already among them, or another one to the same file, is replaced, in its place),
// then those added that no longer set anything dropped (all their values set again since), links kept (they may set some once
// read again).
export function addLayer(layers, layer, { insecure = false } = {}) {
  const again = (l, i) => i > 0 && readable(layer.source) && l.source.kind === layer.source.kind && (l.source.service || '') === (layer.source.service || '')
    && (l.source.url === layer.source.url || (l.source.kind === 'link' && sameFile(l.source.url, layer.source.url)));
  const same = layers.findIndex(again);
  const list = layers.filter((l, i) => i <= same || !again(l, i));
  const ids = new Set(list.map((l) => l.source.id));
  let n = list.length;
  while (ids.has(`add-${n}`)) n += 1;
  const placed = { source: { ...layer.source, id: same >= 0 ? list[same].source.id : `add-${n}`, role: 'added' }, raw: layer.raw };
  if (same >= 0) list[same] = placed;
  else list.push(placed);
  const result = composeOrg(list, { insecure });
  if (result.problems) return result;
  const used = new Set(Object.values(result.settings.valueSources));
  const kept = list.filter((l, i) => i === 0 || readable(l.source) || used.has(l.source.id));
  if (kept.length === list.length) return { settings: result.settings, layers: list };
  const made = composeOrg(kept, { insecure });
  return made.problems ? made : { settings: made.settings, layers: kept };
}

// A service that moved to another site (1.89.1): the same `id` in `before` and `after`, another origin. The settings links
// (`layers`' sources of kind link) on its former site then read the same path on its new site, as the organization's
// settings now place that service there; never a link whose former site `after` still uses (Talentia, VDoc, the companion
// or another service). Resolves to { layers, moved: [{ service, from, to }] } (`layers` as they were when none moved).
export function followMovedServices(layers, before, after) {
  const now = new Map(servicesOf(after).map((s) => [s.id, originKey(s.origin)]));
  const used = new Set([after?.talentia?.url, after?.vdoc?.url, after?.companion?.url, ...servicesOf(after).map((s) => s.origin)].map(originKey).filter(Boolean));
  const moves = new Map();
  for (const s of servicesOf(before)) {
    const from = originKey(s.origin);
    const to = now.get(s.id);
    if (from && to && from !== to && !used.has(from) && !moves.has(from)) moves.set(from, { service: s.id, to });
  }
  const moved = [];
  if (!moves.size) return { layers, moved };
  const next = (layers || []).map((l) => {
    if (l?.source?.kind !== 'link' || !l.source.url) return l;
    let url;
    try { url = new URL(l.source.url); } catch { return l; }
    const move = moves.get(url.origin.toLowerCase());
    if (!move) return l;
    const target = new URL(`${url.pathname}${url.search}`, move.to);
    const label = l.source.label === url.host ? target.host : l.source.label;
    moved.push({ service: move.service, from: url.toString(), to: target.toString() });
    return { ...l, source: { ...l.source, url: target.toString(), label } };
  });
  return moved.length ? { layers: next, moved } : { layers, moved };
}

// The sources that set a section's values ('talentia', 'vdoc', 'receipts', 'companion', 'lineLists', 'name', 'revision',
// 'articleGuide', 'attributes')
// or a service's ('services.<id>'), in the order of the layers.
export function sourcesOfSection(settings, section) {
  const vs = settings?.valueSources || {};
  const ids = new Set(Object.entries(vs).filter(([k]) => k === section || k.startsWith(`${section}.`)).map(([, id]) => id));
  return (settings?.sources || []).filter((s) => ids.has(s.id));
}

// The links among the sources, in order (base first): what a refresh reads again (lib/org-refresh.js).
export const linkSources = (settings) => (settings?.sources || []).filter((s) => s.kind === 'link' && s.url);
// A source that can be read again: a link, or (1.75) settings a service gave through its tab.
const readable = (s) => (s?.kind === 'link' || s?.kind === 'service') && !!s.url;
// Those, in order: links and services' (read through their tabs).
export const readableSources = (settings) => (settings?.sources || []).filter(readable);

// What sets of settings `after` changes from `before` that are sensitive (in red): Talentia's and VDoc's addresses, the
// companion's address and scope, (1.81) the sites invoices are opened on, (1.98) what is newly shared with the companion and
// VDoc's invoice list. (A service's are lib/services.js serviceChanges'.)
export function sensitiveOrgChanges(before, after) {
  if (!before || !after) return [];
  // A companion block that is now a service's legacy alias (1.74): that service's changes say it (serviceChanges), but for
  // the invoices in its snapshots.
  const aliased = !!companionAlias(after);
  const turnedOn = Object.entries(after.companion?.features || {}).some(([f, on]) => on === true && before.companion?.features?.[f] !== true && (!aliased || f === 'invoicesInSnapshot'));
  const pairs = {
    'talentia.url': [before.talentia?.url, after.talentia?.url],
    'vdoc.url': [before.vdoc?.url, after.vdoc?.url],
    'companion.url': [before.companion?.url, after.companion?.url],
    'companion.scope': [before.companion?.scope, after.companion?.scope],
    invoiceLinks: [before, after].map((x) => (x.invoiceLinks || []).map((l) => [l.hosts, l.pathPrefix])),
    'companion.features': [false, turnedOn],
    'vdoc.invoices': [before.vdoc?.invoices, after.vdoc?.invoices],
    // Where a message may be pasted to translate it, and the messages ready to be sent to suppliers.
    'vdoc.mail': [[before.vdoc?.mail?.translation, before.vdoc?.mail?.templates], [after.vdoc?.mail?.translation, after.vdoc?.mail?.templates]],
  };
  return Object.entries(pairs).filter(([field, [a, b]]) => !(aliased && ['companion.url', 'companion.scope'].includes(field)) && JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)).map(([field]) => field);
}

// What `after` adds, changes or takes out of `before`, by section of a settings file: [{ section, state: 'new' | 'changed' |
// 'removed' }] (1.96: the review's list).
export function sectionChanges(before, after) {
  const [a, b] = [before, after].map((x) => exportOrgSettings(x));
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !['format', 'version', 'revision'].includes(k))
    .map((section) => ({ section, state: a[section] == null ? 'new' : b[section] == null ? 'removed' : JSON.stringify(a[section]) === JSON.stringify(b[section]) ? '' : 'changed' }))
    .filter((x) => x.state);
}

// Whether two settings are the same for what PO Boost does (where they came from aside).
export const sameSettings = (a, b) => !!a && !!b && JSON.stringify(exportOrgSettings(a)) === JSON.stringify(exportOrgSettings(b));
