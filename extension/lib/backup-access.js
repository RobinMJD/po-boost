// Access to the organization's settings in a backup (1.96): the configuration links, the keys that open their files, and the
// settings last read, layer by layer, so that a new computer works again without anything to ask for, offline or with a
// link that no longer works included.
//
// These keys open every settings file of the organization: the backup's password alone never protects them. They are
// encrypted a first time with a recovery code PO Boost makes at each export (135 random bits), then again with the rest of the
// file by its password (lib/protect.js). The two secrets have nothing in common; the code is shown once and kept nowhere.
//
//   settingsAccess: { v: 1, cipher: 'AES-256-GCM', kdf: 'HKDF-SHA-256', salt, iv, data }     (base64url)
//   data, once opened: { layers: [{ source, raw }], links: [{ url, keys, signed, loadedAt, move? }] }
//
// PO Boost before 1.96 ignores this part of a backup and imports the rest. Nothing of it is trusted: every layer, link and
// key read back passes the checks of a settings file.
import { ORG_KEY, storedOrgSettings, settingsLinkOf, sourceRecordOf, sameFile } from './org-config.js';
import { layersOf, composeOrg, addLayer, parseOrgAddition, sameSettings, MAX_SOURCES } from './org-merge.js';
import { LAYERS_KEY, LINKS_KEY, linksOf, recordOf, parseBase } from './org-refresh.js';
import { readUserKey } from './org-envelope.js';

export const ACCESS_VERSION = 1;
const CIPHER = 'AES-256-GCM';
const KDF = 'HKDF-SHA-256';
const PURPOSE = 'po-boost backup: access to the organization settings';
const B64URL = /^[A-Za-z0-9_-]+$/;

const encoder = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const boundTo = () => encoder.encode([PURPOSE, ACCESS_VERSION, CIPHER, KDF].join('\n'));

const toB64url = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (text) => (typeof text === 'string' && B64URL.test(text) && text.length % 4 !== 1
  ? Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) : null);

// ---------------------------------------------------------------- the recovery code

// 27 random characters (135 bits), then one that catches typing errors, in groups of four. No I, L, O nor U: those read as
// 1 or 0 are taken as such, U is refused.
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_CHARS = 27;
export const CODE_CHARS = RANDOM_CHARS + 1;

// A sum over GF(32) (x^5 + x^2 + 1), each place with its own weight: any one character changed, or any two swapped, gives
// another one.
function checkOf(values) {
  let sum = 0;
  for (const v of values) {
    sum = (sum ^ v) << 1;
    if (sum & 32) sum ^= 0b100101;
  }
  return sum;
}

export const groupCode = (code) => code.match(/.{1,4}/g).join('-');

export function newRecoveryCode() {
  const values = Array.from(random(RANDOM_CHARS), (b) => b & 31);
  return groupCode([...values, checkOf(values)].map((v) => LETTERS[v]).join(''));
}

// A code as typed or pasted (case, spaces and dashes aside): { code } without its dashes, or { problem }: 'empty',
// 'length' or 'typing'.
export function readRecoveryCode(value) {
  const code = String(value ?? '').toUpperCase().replace(/[\s\u200b-\u200f\u2060\ufeff\p{Pd}_.]/gu, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!code) return { problem: 'empty' };
  if (code.length !== CODE_CHARS) return { problem: 'length' };
  const values = [...code].map((c) => LETTERS.indexOf(c));
  if (values.includes(-1) || checkOf(values.slice(0, RANDOM_CHARS)) !== values[RANDOM_CHARS]) return { problem: 'typing' };
  return { code };
}

async function keyOf(code, salt) {
  const base = await subtle().importKey('raw', encoder.encode(code), 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: boundTo() }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// ---------------------------------------------------------------- sealed and opened

// `access` (collectAccess()) for the file, and the code that opens it: { section, code }.
export async function sealAccess(access) {
  const code = newRecoveryCode();
  const salt = random(32);
  const iv = random(12);
  const key = await keyOf(readRecoveryCode(code).code, salt);
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: boundTo(), tagLength: 128 }, key, encoder.encode(JSON.stringify(access))));
  return { section: { v: ACCESS_VERSION, cipher: CIPHER, kdf: KDF, salt: toB64url(salt), iv: toB64url(iv), data: toB64url(data) }, code };
}

// Whether a backup's section can be asked its code: null when it can, else 'newer' (another PO Boost's) or 'damaged'.
export function accessProblem(section) {
  if (!isMap(section)) return 'damaged';
  if (Number.isInteger(section.v) && section.v > ACCESS_VERSION) return 'newer';
  const [salt, iv, data] = [section.salt, section.iv, section.data].map(fromB64url);
  return section.v === ACCESS_VERSION && section.cipher === CIPHER && section.kdf === KDF && salt?.length === 32 && iv?.length === 12 && data?.length > 16 ? null : 'damaged';
}

// { access }, or { problem }: 'empty', 'length', 'typing' (the code), 'code' (another file's code, or the section was changed:
// the two cannot be told apart), 'newer' or 'damaged' (the section).
export async function openAccess(section, typed) {
  const broken = accessProblem(section);
  if (broken) return { problem: broken };
  const { code, problem } = readRecoveryCode(typed);
  if (problem) return { problem };
  let plain;
  try {
    const key = await keyOf(code, fromB64url(section.salt));
    plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64url(section.iv), additionalData: boundTo(), tagLength: 128 }, key, fromB64url(section.data));
  } catch {
    return { problem: 'code' };
  }
  try {
    return { access: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)) };
  } catch {
    return { problem: 'damaged' };
  }
}

// ---------------------------------------------------------------- what goes in

const keyText = (v) => String(v ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

// What this browser (`stored`: store.getAll()) knows of the organization's settings, or null: none, the demo's, or those a
// company policy gives (`policy`: lib/org-policy.js), which every computer gets from it.
export function collectAccess(stored, { policy = null, insecure = false } = {}) {
  const org = storedOrgSettings(stored?.[ORG_KEY] ?? null, { insecure });
  if (!org || org.demo) return null;
  const state = linksOf(stored[LINKS_KEY]);
  const given = (s) => (s.role === 'base' && !!policy?.link && !!state.policy) || (s.kind === 'link' && !!policy?.link && sameFile(s.url, policy.link));
  const layers = layersOf(org, stored[LAYERS_KEY]).filter((l) => l.source.kind !== 'demo' && !given(l.source));
  if (!layers.length) return null;
  const links = [];
  for (const { source } of layers) {
    const r = source.kind === 'link' && source.url ? state.links[source.url] : null;
    if (!r) continue;
    const keys = r.keys.filter((k) => !policy?.key || keyText(k) !== keyText(policy.key));
    links.push({ url: source.url, keys, signed: r.signed, loadedAt: r.loadedAt, ...(r.move ? { move: r.move } : {}) });
  }
  return { layers, links };
}

// ---------------------------------------------------------------- what comes out

// Opened access, checked as if it came from anyone: { layers, records } or null.
async function readAccess(access, { insecure }) {
  if (!isMap(access) || !Array.isArray(access.layers) || !access.layers.length || access.layers.length > MAX_SOURCES) return null;
  const layers = [];
  for (const l of access.layers) {
    if (!isMap(l?.source) || !isMap(l.raw)) return null;
    const source = sourceRecordOf(l.source);
    if (source.kind === 'demo' || (source.kind === 'link' && !settingsLinkOf(source.url, { insecure }).url)) return null;
    if ((source.role === 'base') !== (source.id === 'base') || (source.role === 'base' && layers.length)) return null;
    const read = source.role === 'base' ? parseBase(l.raw, { insecure }) : parseOrgAddition(l.raw, { insecure });
    if (!read.raw) return null;
    layers.push({ source, raw: read.raw });
  }
  const records = {};
  const used = new Set(layers.filter((l) => l.source.kind === 'link').map((l) => l.source.url));
  for (const x of Array.isArray(access.links) ? access.links.slice(0, MAX_SOURCES) : []) {
    if (!isMap(x) || !used.has(x.url)) continue;
    const keys = [];
    for (const k of Array.isArray(x.keys) ? x.keys.slice(0, 2) : []) {
      const { key } = await readUserKey(k);
      if (key) keys.push(key.text);
    }
    records[x.url] = recordOf({ keys, signed: x.signed, loadedAt: x.loadedAt, move: settingsLinkOf(x.move, { insecure }).url?.toString() || '' });
  }
  return { layers, records };
}

// What restoring `access` would do here (`stored`: this browser's settings, layers and links; `policy`: this computer's).
// { state, settings?, layers?, records? }: 'use' (settings to review: none is in use, or they would change), 'same' (all here
// already), 'older' (those in use are newer: kept), 'policy' (a company policy gives this computer's: kept), 'partial' (only
// settings to add on top, and none in use), 'damaged'.
export async function planAccess(access, stored, { policy = null, insecure = false } = {}) {
  const read = await readAccess(access, { insecure });
  if (!read) return { state: 'damaged' };
  const saved = storedOrgSettings(stored?.[ORG_KEY] ?? null, { insecure });
  const org = saved && !saved.demo ? saved : null;
  const known = linksOf(stored?.[LINKS_KEY]).links;
  const now = org ? layersOf(org, stored?.[LAYERS_KEY]) : [];
  const layers = [];
  const records = {};
  for (const layer of read.layers) {
    const { source } = layer;
    const isLink = source.kind === 'link';
    // A policy's settings always win.
    if (policy?.link && (source.role === 'base' || (isLink && sameFile(source.url, policy.link)))) continue;
    // The same file in use here: its access that works stays, with its keys, and its settings when they are newer.
    const mine = isLink ? now.find((l) => l.source.kind === 'link' && l.source.role === source.role && sameFile(l.source.url, source.url)) : null;
    const rec = mine ? known[mine.source.url] : null;
    const works = !!rec && !rec.problem && !rec.need;
    const url = works ? mine.source.url : source.url;
    const newer = !!mine && source.role === 'added' && (mine.raw.revision ?? -1) > (layer.raw.revision ?? -1);
    layers.push({ source: { ...source, ...(isLink ? { url, label: works ? mine.source.label : source.label } : {}) }, raw: newer ? mine.raw : layer.raw });
    const theirs = read.records[source.url];
    if (!isLink || !(theirs || rec)) continue;
    const keys = works ? [...rec.keys, ...(theirs?.keys || [])] : [...(theirs?.keys || []), ...(rec?.keys || [])];
    records[url] = recordOf({ ...(works ? rec : theirs || rec), keys: [...new Set(keys)], signed: rec?.signed === true || theirs?.signed === true });
  }
  if (!layers.length) return { state: 'policy' };
  let made;
  const main = layers[0].source.role === 'base';
  if (main) made = { ...composeOrg(layers, { insecure }), layers };
  else {
    if (!org) return { state: policy?.link ? 'policy' : 'partial' };
    made = { layers: now };
    for (const l of layers) {
      made = addLayer(made.layers, l, { insecure });
      if (made.problems) break;
    }
  }
  if (!made.settings) return { state: 'damaged' };
  const out = { settings: made.settings, layers: made.layers, records };
  if (main && org && org.revision != null && (made.settings.revision ?? -1) < org.revision && sameOrganization(org, made.settings)) return { state: 'older', ...out };
  const placeOf = (l) => [l.source.role, l.source.kind, l.source.url || '', l.source.service || ''].join('\n');
  const here = !!org && sameSettings(org, made.settings) && now.map(placeOf).join('\n\n') === made.layers.map(placeOf).join('\n\n')
    && Object.entries(records).every(([url, r]) => r.keys.every((k) => known[url]?.keys.includes(k)));
  return { state: here ? 'same' : 'use', ...out };
}

// Whether two settings are the same organization's, one maybe newer: the same Talentia, or the same main file.
const mainLink = (s) => s.sources?.[0]?.url || s.source?.url || '';
const sameOrganization = (a, b) => a.talentia.url === b.talentia.url || (!!mainLink(a) && sameFile(mainLink(a), mainLink(b)));
