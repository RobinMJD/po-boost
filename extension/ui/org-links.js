// The configuration links on PO Boost's pages (1.96): the refresh the service worker runs too (lib/org-refresh.js), what is
// known of each link, and the browser's permission for their sites, which only a click on a page may ask for.
import { h, icon } from './dom.js';
import { t } from '../lib/i18n.js';
import { INSECURE } from '../org.js';
import { ORG_KEY, storedOrgSettings, settingsLinkOf, sameFile } from '../lib/org-config.js';
import { readContact, contactLabel, contactLink, contactText, CONTACT_ICONS } from '../lib/org-contact.js';
import { createOrgRefresh, linksOf, linksUsed, originsInUse, readUrl, recordFor, LINKS_KEY, BEFORE_DEMO_KEY } from '../lib/org-refresh.js';
import { patternOf, reconcileOrigins } from '../lib/host-access.js';
import { todayIso } from '../lib/format.js';
import { policyOf, readPolicy, linkWaiting } from '../lib/org-policy.js';
import { SAID_KEY } from '../lib/store.js';

const permissions = () => globalThis.chrome?.permissions;
const area = () => globalThis.chrome.storage.local;
const managed = () => globalThis.chrome?.storage?.managed || null;
export const appVersion = () => globalThis.chrome?.runtime?.getManifest?.()?.version || '';

let refresh = null;
export const orgRefresh = () => {
  refresh ||= createOrgRefresh({ area: area(), permissions: permissions(), managed: managed(), version: appVersion(), insecure: INSECURE });
  return refresh;
};

// ---------------------------------------------------------------- what is known of each link

// Kept up to date as the service worker writes it: read without waiting, a click must ask for the sites at once.
let state = linksOf(null);
// The link and key IT gave through the browser's policies (lib/org-policy.js), read ahead for the same reason.
let policy = policyOf(null);
// The settings saved in this browser: a link may be replaced there with nothing else to start PO Boost again for.
let saved = null;
const latest = (org) => (saved && !saved.demo ? saved : org);
let started = null;
const watchers = new Set();
export const linkState = () => state;
export const onLinkState = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
export const linkPolicy = () => policy;
// The link IT gave, when the settings in use did not come from it: '' else.
export const givenLink = (org) => linkWaiting(latest(org), policy, state.policy);
export function startLinkState() {
  started ||= (async () => {
    const tell = () => { for (const fn of [...watchers]) fn(state); };
    globalThis.chrome?.storage?.onChanged?.addListener(async (changes, where) => {
      if (where === 'managed') policy = await readPolicy(managed(), { insecure: INSECURE });
      else if (where === 'local' && (changes[LINKS_KEY] || changes[ORG_KEY])) {
        if (changes[LINKS_KEY]) state = linksOf(changes[LINKS_KEY].newValue);
        if (changes[ORG_KEY]) saved = storedOrgSettings(changes[ORG_KEY].newValue ?? null, { insecure: INSECURE });
      } else return;
      tell();
    });
    const [stored, given] = await Promise.all([area().get([LINKS_KEY, ORG_KEY]).catch(() => ({})), readPolicy(managed(), { insecure: INSECURE })]);
    state = linksOf(stored?.[LINKS_KEY]);
    saved = storedOrgSettings(stored?.[ORG_KEY] ?? null, { insecure: INSECURE });
    policy = given;
    tell();
  })();
  return started;
}

// The links of `org`, in order: { source, record } (record: null until one was read by 1.96).
export const linksWithState = (org) => linksUsed(latest(org)).map((source) => ({ source, record: state.links[source.url] || null }));

// ---------------------------------------------------------------- their sites

// Asks the browser for the sites of `urls`: call it in the click's own task, before any await. Resolves to whether it agreed.
export function askSites(urls) {
  const origins = [...new Set(urls.map((u) => settingsLinkOf(u, { insecure: INSECURE }).url).filter((u) => u?.protocol === 'https:').map((u) => u.origin))];
  if (!origins.length) return Promise.resolve(true);
  try {
    return Promise.resolve(permissions().request({ origins: origins.map(patternOf) })).then((v) => v === true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}
export const linkUrls = (org) => linksUsed(latest(org)).map((s) => s.url);

// Links being read: the sites they need stay reachable until they are.
const linkReads = new Set();

// The sites to keep: those the settings saved in this browser need now, which another tab may have changed since this page
// read them (1.64.4), and the new links' not read yet; those kept while the demo runs (1.98); `org`'s when they cannot be read.
async function neededOrigins(org) {
  try {
    const now = await area().get([ORG_KEY, LINKS_KEY, BEFORE_DEMO_KEY]);
    const demo = storedOrgSettings(now?.[ORG_KEY] ?? null, { insecure: INSECURE })?.demo;
    const stored = demo ? now[BEFORE_DEMO_KEY] : now;
    const saved = storedOrgSettings(stored?.[ORG_KEY] ?? null, { insecure: INSECURE });
    const known = linksOf(stored?.[LINKS_KEY]).links;
    const moves = linksUsed(saved).map((s) => settingsLinkOf(known[s.url]?.move || '', { insecure: INSECURE }).url?.origin).filter(Boolean);
    return [...originsInUse(saved), ...moves];
  } catch {
    return originsInUse(org);
  }
}
// Every other site is let go (1.64.1), once no link is being read. `more`: origins to keep as well.
export async function letGoUnused(org = null, more = []) {
  await Promise.allSettled([...linkReads]);
  return reconcileOrigins([...new Set([...(await neededOrigins(org)), ...more])]);
}

// A settings file at a link the user gave: read once the browser let PO Boost reach its site (asked first, as the click that
// called this allows: no await may come before). Never a page of Talentia's or VDoc's applications, and never past a
// redirect (1.64.4, lib/org-config.js settingsLinkOf): such a request could change data there, sent as the user. The site
// stays reachable until letGoUnused(). `key`: typed in; `keys`: received with the link from another computer. The keys known for this link, or for the one to the same file it replaces, are tried too. Resolves to readUrl's answer (lib/org-refresh.js), with
// `wasSigned` when this link used to give signed settings and no longer does, `keyUnused` when IT gave a key for it and it gives
// clear ones. `asked`: the sites already asked in the same click.
export function readSettingsLink(raw, { key = '', keys = [], asked: given = null } = {}) {
  const { url, problem } = settingsLinkOf(raw, { insecure: INSECURE });
  if (problem) return Promise.resolve({ problems: [problem] });
  const link = url.toString();
  const asked = given || askSites([link]);
  const read = (async () => {
    if (!(await asked)) return { problems: [{ key: 'org.err.urlPermission', params: { host: url.host } }], url: link };
    const known = recordFor(state.links, link);
    const got = await readUrl(link, { keys: [key, ...keys, ...(known?.keys || []), policy.key].filter(Boolean), role: 'any' }, orgRefresh().env);
    return { ...got, url: link, wasSigned: !!got.raw && !got.signed && known?.signed === true, keyUnused: !!got.raw && !got.signed && !!policy.key && sameFile(link, policy.link) };
  })();
  linkReads.add(read);
  const done = () => linkReads.delete(read);
  read.then(done, done);
  // Not read: its site is let go at once.
  read.then((got) => { if (got.problems && got.need !== 'key') letGoUnused(); }, () => {});
  return read;
}

// ---------------------------------------------------------------- said to the user

// yyyy-MM-dd HH:mm, in this computer's time; '' for none.
export function stampOf(at) {
  const d = new Date(at || NaN);
  return Number.isNaN(d.getTime()) ? '' : `${todayIso(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export const dayOf = (at) => stampOf(at).slice(0, 10);

// A problem of the settings as the user reads it (a field by its label).
export const problemText = (p) => t(p.key, { ...(p.params || {}), path: p.path || '', ...(p.params?.field ? { field: t(`org.f.vdoc.${p.params.field}`) } : {}) });

// A link that gives access no more (401, 403): only another link helps, the contact being beside it.
export const accessLost = (p) => p?.key === 'org.err.signIn';
// The same, where nothing else says that the settings in use are kept.
export const problemKept = (p) => [problemText(p), accessLost(p) ? t('org.err.kept') : ''].filter(Boolean).join(' ');

// The owner's own contact, when the settings give one: a button (an e-mail, a Teams chat or a page), or null. `need`: what the
// text ready to send asks for (lib/org-contact.js contactText); `missing`: the ids of the settings not set up.
export function contactButton(org, { testId = 'org-contact', cls = 'btn', need = 'other', missing = [], link = false } = {}) {
  const contact = readContact(org?.contact);
  if (!contact) return null;
  const text = contactText({ need, missing: missing.map((id) => t(`orgst.${id}.name`)), link, version: appVersion(), revision: org.revision });
  return h('a', {
    class: cls, href: contactLink(org.contact, text), 'data-testid': testId, 'data-kind': contact.kind,
    ...(contact.kind === 'mail' ? {} : { target: '_blank', rel: 'noopener noreferrer' }),
  }, icon(CONTACT_ICONS[contact.kind], { size: 16 }), contactLabel(org.contact));
}

// ---------------------------------------------------------------- settings saved by this page

// Settings this page saves itself: it starts again on its own, and needs no "Reload" (ui/org-updates.js).
let own = false;
export const savedHere = () => { own = true; };
// A refresh from this page that put nothing in use.
export const notSavedHere = () => { own = false; };
export const isSavedHere = () => own;

// A message for after PO Boost starts again.
export const sayAfterReload = (key) => { try { sessionStorage.setItem(SAID_KEY, key); } catch { /* no page storage */ } };
export function takeSaid() {
  try {
    const key = sessionStorage.getItem(SAID_KEY);
    sessionStorage.removeItem(SAID_KEY);
    return key || '';
  } catch {
    return '';
  }
}
