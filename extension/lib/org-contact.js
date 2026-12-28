// The owner's contact in the organization settings (1.96): an e-mail address, a Teams chat, or a page (a help desk's form).
// What its button says and opens, with a short text ready to send, that the user reads and may change first. Without UI;
// PO Boost itself sends nothing, and asks nothing of Teams.
import { contactHref, shownLink } from './org-config.js';
import { t } from './i18n.js';

// Teams' own sites, compared whole: teams.microsoft.com.example.test is another site.
const TEAMS_HOSTS = new Set(['teams.microsoft.com', 'teams.cloud.microsoft']);
// Microsoft's "start a chat" link, to the people of its `users`: the only one that takes a `message`. A link to an existing
// chat (/l/chat/19:…/conversations) takes none.
const START_RE = /^\/l\/chat\/0\/0\/?$/;
// A message of a chat, not of a channel: what Teams' "Copy link" gives, the chat's id in it.
const MESSAGE_RE = /^\/l\/message\/(19(?::|%3a)[^/]+(?:@|%40)(?:thread\.v2|unq\.gbl\.spaces))\//i;

const isMail = (v) => contactHref(v).startsWith('mailto:');
const queryKeys = (u) => [...u.searchParams.keys()].map((k) => k.toLowerCase());

// What a contact is: { kind: 'mail' | 'teams' | 'page', href, address, starts, message }, or null. `address`: the person's, ''
// when not known; `starts`: a chat link that takes a text; `message`: it has the owner's own.
export function readContact(value) {
  const href = contactHref(value);
  if (!href) return null;
  if (isMail(value)) return { kind: 'mail', href, address: String(value), starts: false, message: false };
  const u = new URL(href);
  if (!TEAMS_HOSTS.has(u.host) || !/^\/l\/chat\/[^/]/.test(u.pathname)) return { kind: 'page', href, address: '', starts: false, message: false };
  const starts = START_RE.test(u.pathname) && queryKeys(u).includes('users');
  const users = starts ? [...u.searchParams].filter(([k]) => k.toLowerCase() === 'users').map(([, v]) => v).join(',') : '';
  return { kind: 'teams', href, address: isMail(users) ? users : '', starts, message: starts && queryKeys(u).includes('message') };
}

// ---------------------------------------------------------------- shown

const LABELS = { mail: 'orgl.contact.mail', teams: 'orgl.contact.teams', page: 'orgl.contact' };
export const CONTACT_ICONS = Object.freeze({ mail: 'mail', teams: 'chat', page: 'send' });
export const contactLabel = (value) => t(LABELS[readContact(value)?.kind] || 'orgl.contact');

// The contact as users read it: never a Teams link, nor what a page's query holds.
export function contactShown(value) {
  const c = readContact(value);
  if (!c) return '';
  if (c.kind === 'teams') return c.address ? t('orgl.teamsWith', { who: c.address }) : t('orgl.teams');
  return c.address || shownLink(c.href);
}

// What the button does, for the owner (views/publish.js, dev/scripts/settings-file.mjs).
export function contactDoes(value) {
  const c = readContact(value);
  if (!c) return t('pub.contact.none');
  const what = c.kind !== 'teams' ? c.kind : !c.starts ? 'teamsChat' : c.message ? 'teamsOwn' : 'teams';
  return t(`pub.contact.${what}`, { button: contactLabel(value), who: c.address || (c.kind === 'page' ? shownLink(c.href) : t('pub.contact.people')) });
}

// ---------------------------------------------------------------- the text ready to send

export const CONTACT_NEEDS = Object.freeze(['link', 'first', 'key', 'keyFirst', 'missing', 'other']);

// { subject, body, line }: what is needed (`need`, one of CONTACT_NEEDS), PO Boost's version and the settings' revision, and
// nothing else: no link, no key, no name, nothing of the POs. `missing`: the settings not set up, by their names in PO
// Boost; `link`: those came without a link, asked for too. `line`: the same on one line, for a chat.
export function contactText({ need = 'other', missing = [], link = false, version = '', revision = null } = {}) {
  const about = CONTACT_NEEDS.includes(need) ? need : 'other';
  const ask = [t(`orgl.ask.${about}`, { list: missing.join(', ') }), about === 'missing' && link ? t('orgl.ask.linkToo') : ''].filter(Boolean).join(' ');
  const from = `PO Boost ${version}`.trim();
  const foot = revision == null || revision === '' ? t('orgl.ask.noRevision', { from }) : t('orgl.ask.revision', { from, n: revision });
  return {
    subject: t(`orgl.subject.${about}`),
    body: [t('orgl.ask.hello'), ask, t('orgl.ask.thanks'), foot].join('\r\n\r\n'),
    line: t('orgl.ask.line', { ask, foot }),
  };
}

// The address the button opens: the contact, with contactText()'s text where it takes one and the owner gave none.
export function contactLink(value, text = null) {
  const c = readContact(value);
  if (!c) return '';
  if (!text) return c.href;
  const enc = encodeURIComponent;
  if (c.kind === 'mail') return `${c.href}?subject=${enc(text.subject)}&body=${enc(text.body)}`;
  if (!c.starts || c.message) return c.href;
  const u = new URL(c.href);
  u.search += `&message=${enc(text.line)}`;
  return u.toString();
}

// ---------------------------------------------------------------- typed by the owner

export const teamsLinkTo = (address) => `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(address)}`;

// The contact to publish, from what the owner chose (`kind`) and typed: { value } or { problem }. For Teams, a person's address
// or a chat's link; the link of a message of a chat gives that chat.
export function contactFrom(kind, typed) {
  let value = String(typed ?? '').trim();
  if (!value) return { value: '' };
  if (kind === 'teams') {
    if (isMail(value)) return { value: teamsLinkTo(value) };
    const href = contactHref(value);
    const u = href ? new URL(href) : null;
    const chat = u && TEAMS_HOSTS.has(u.host) ? MESSAGE_RE.exec(u.pathname)?.[1] : null;
    if (chat) value = `${u.origin}/l/chat/${chat}/conversations`;
  }
  const found = readContact(value)?.kind;
  if (kind === 'page' ? found && found !== 'mail' : found === kind) return { value };
  return { problem: { key: `org.err.contact.${kind}` } };
}

// The same from the command line: `teams:` before a person's address, else what it is by itself.
export function contactArg(typed) {
  const text = String(typed ?? '').trim();
  if (/^teams:/i.test(text)) return text.length > 6 ? contactFrom('teams', text.slice(6)) : { problem: { key: 'org.err.contact.teams' } };
  if (!text || isMail(text)) return { value: text };
  const chat = contactFrom('teams', text);
  return chat.problem ? { value: text } : chat;
}

// A contact as the owner typed it: { kind, text }.
export function typedContact(value) {
  const c = readContact(value);
  if (!c) return { kind: 'mail', text: String(value ?? '') };
  return { kind: c.kind, text: c.address && value === teamsLinkTo(c.address) ? c.address : String(value) };
}
