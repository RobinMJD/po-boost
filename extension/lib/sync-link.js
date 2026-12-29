// The configuration link and the users' key between the user's computers (1.99): one item of the browser's sync, apart
// from the synced copy of the data, written only from an approved work account (lib/sync-account.js). Keys of the same
// link follow from one computer to the others; a different link is never applied by itself.
import { SYNC_PREFIX, hashOf } from './profile-sync.js';
import { layersOf } from './org-merge.js';
import { linksOf, recordFor } from './org-refresh.js';

// Under PO Boost's prefix: deleted with the synced copy, by any version.
export const LINK_KEY = `${SYNC_PREFIX}link`;
const LINK_FORMAT = 1;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const strings = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, max) : []);

// What this computer would share: { url, keys, signed, tenants, talentia, name }, or null when its settings come from no
// link. `signed`: the link served a signed file, so a new computer takes no other from it.
export function linkHere(org, { layers, links }, tenants) {
  if (!org || org.demo) return null;
  const source = layersOf(org, layers)[0]?.source;
  if (source?.kind !== 'link' || !source.url) return null;
  const known = recordFor(linksOf(links).links, source.url);
  return { url: source.url, keys: strings(known?.keys, 2), signed: known?.signed === true, tenants: [...tenants], talentia: org.talentia.url, name: org.name || '' };
}

// The synced item read: { url, keys, signed, tenants, talentia, name, from, at, by }, null when there is none, or
// { newer: true } (a later PO Boost's: left as it is).
export function linkItem(value) {
  if (value == null) return null;
  if (!isMap(value)) return null;
  if (Number(value.v) > LINK_FORMAT) return { newer: true, tenants: strings(value.tenants, 20) };
  if (value.v !== LINK_FORMAT || typeof value.url !== 'string' || !value.url) return null;
  const text = (x) => (typeof x === 'string' ? x : '');
  return {
    url: value.url, keys: strings(value.keys, 2), signed: value.signed === true, tenants: strings(value.tenants, 20), talentia: text(value.talentia), name: text(value.name),
    from: text(value.from), by: text(value.by), at: Number(value.at) || 0,
  };
}

export const linkPrint = (l) => hashOf({ url: l.url, keys: l.keys, tenants: [...l.tenants].sort(), talentia: l.talentia });

// One sync of the link and key: { write?: the item to store, adopt?: keys to take here, memory? }. `memory`: what was
// last agreed here ({ mine, seen }). The newest change wins; this computer's own, when both changed.
export function mergeLink(here, item, memory) {
  if (!here || item?.newer) return {};
  const mine = linkPrint(here);
  const sameLink = item?.url === here.url;
  // Once a link is known to serve signed files, it stays so, whichever computer writes.
  const write = () => ({ write: { v: LINK_FORMAT, ...here, signed: here.signed === true || (sameLink && item.signed) }, memory: { mine, seen: mine } });
  if (!item) return write();
  const theirs = linkPrint(item);
  if (theirs === mine) return here.signed && !item.signed ? write() : { memory: { mine, seen: mine } };
  if (memory ? memory.mine !== mine : !sameLink) return write();
  if (!sameLink || theirs === memory?.seen) return {};
  const keys = [...new Set([...item.keys, ...here.keys])].slice(0, 2);
  const after = linkPrint({ ...here, keys });
  return { ...(after === mine ? {} : { adopt: keys }), memory: { mine: after, seen: theirs } };
}
