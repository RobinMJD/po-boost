// The settings file an owner publishes at the users' link (1.96): made from settings, clear or encrypted and signed, then
// read back as PO Boost reads it. Used by the owner's page (views/publish.js) and by the command line
// (dev/scripts/settings-file.mjs). Nothing here is sent anywhere.
import { contactHref } from './org-config.js';
import { composeOrg } from './org-merge.js';
import { readContent } from './org-refresh.js';
import { sealedOf, openSealed, readUserKey, sealSettings } from './org-envelope.js';
import { syncProblems } from './sync-policy.js';

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// The settings in a file the owner chose, to work on: { raw, signed } or { problems, need? }. An encrypted one is opened with
// `keys` (users' keys, as text).
export async function openToEdit(text, { keys = [] } = {}) {
  let content = String(text ?? '');
  const sealed = sealedOf(content);
  if (sealed?.problem) return { problems: [sealed.problem] };
  if (sealed) {
    const known = (await Promise.all(keys.map((k) => readUserKey(k)))).map((x) => x.key).filter(Boolean);
    const opened = await openSealed(sealed.envelope, known);
    if (opened.problem) return { problems: [opened.problem], ...(opened.otherKey ? { need: 'key' } : {}) };
    content = opened.text;
  }
  try {
    const raw = JSON.parse(content.replace(/^\ufeff/, ''));
    if (isObj(raw)) return { raw, signed: !!sealed };
  } catch { /* said below */ }
  return { problems: [{ key: 'org.err.json' }] };
}

// Settings on their own, or to add on top of others: those that name no Talentia.
export const roleOf = (raw) => (raw?.talentia == null ? 'added' : 'base');

// The file to publish: { text, read, settings } or { problems }. `raw`: the settings, as a file holds them. `contact`, `revision` and
// `link` (the link that replaces this one) replace the file's own; '' takes them out, undefined leaves them. `owners`: the
// key pairs it is encrypted and signed for (readOwnerKey's), none for a clear file. `next`: the one of `owners` whose key
// the users are to hold next, written in the file; null takes one out.
export async function prepareSettings(raw, { contact, revision, link, owners = [], next, insecure = false } = {}) {
  const out = structuredClone(raw);
  const put = (at, key, value) => {
    if (value === undefined) return;
    if (value === '' || value == null) delete at[key];
    else at[key] = value;
  };
  if (contact && !contactHref(contact)) return { problems: [{ key: 'org.err.contact' }] };
  put(out, 'contact', contact);
  put(out, 'revision', revision);
  // Without one, an older signed file put back at the link could not be told from the present one (1.98).
  if (owners.length && !Number.isInteger(out.revision)) return { problems: [{ key: 'org.pub.err.revision' }] };
  const updates = isObj(out.updates) ? { ...out.updates } : {};
  put(updates, 'link', link);
  put(updates, 'nextKey', next === undefined ? undefined : next?.user ?? null);
  // A key anyone at the link could read would open nothing safely.
  if (updates.nextKey && !owners.length) return { problems: [{ key: 'org.pub.err.nextClear' }] };
  if (Object.keys(updates).length) out.updates = updates;
  else delete out.updates;
  const clear = `${JSON.stringify(out, null, 2)}\n`;
  const text = owners.length ? await sealSettings(clear, owners) : clear;
  return checkFile(text, { keys: owners.map((o) => o.user), insecure });
}

// A published file read as PO Boost reads it, with each of `keys` in turn: { text, read, settings } (`settings`: as in use, null for
// settings to add) or { problems, need? }.
export async function checkFile(text, { keys = [], insecure = false } = {}) {
  let read = null;
  for (const key of keys.length ? keys : ['']) {
    const opened = await openToEdit(text, { keys: [key] });
    if (opened.problems) return opened;
    // Only the base settings say where sync may run: one added on top would be ignored.
    if (roleOf(opened.raw) === 'added' && opened.raw?.sync != null) return { problems: [{ key: 'org.err.syncAddOn', path: 'sync' }] };
    read = await readContent(text, { keys: [key], role: roleOf(opened.raw), insecure });
    if (read.problems) return read;
  }
  if (roleOf(read.raw) === 'added') return { text, read, settings: null };
  const made = composeOrg([{ source: { kind: 'file', role: 'base', url: '', label: '', at: new Date().toISOString() }, raw: read.raw }], { insecure });
  if (made.problems) return made;
  const problems = syncProblems(made.settings.sync);
  return problems.length ? { problems } : { text, read, settings: made.settings };
}
