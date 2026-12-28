// Which popup about the configuration link is due (1.96, shown by ui/org-notice.js): one at a time, never two in a day, the
// one about settings not set up (1.95) included.
import { linksUsed } from './org-refresh.js';

export const PROMPTS_KEY = 'orgPrompts'; // { at, shown: { [id]: ms } }: the last popup, and when each was shown
const DAY = 24 * 60 * 60e3;
export const GAP_MS = DAY;
export const NEED_MS = 7 * DAY;
export const NONE_MS = 30 * DAY;
const KEEP_MS = 90 * DAY;
// In this order: without its key nothing is read; without its site neither; then what only the user may accept.
const NEEDS = ['key', 'site', 'confirm'];

const promptsOf = (v) => ({
  at: Number.isFinite(v?.at) ? v.at : 0,
  shown: Object.fromEntries(Object.entries(v?.shown && typeof v.shown === 'object' ? v.shown : {}).filter(([, at]) => Number.isFinite(at))),
});
// A date ahead of the clock (put back since) does not hold a popup back.
const passed = (at, ms, now) => !at || now - at >= ms || now < at;

// Whether the organization's own settings came without a link: from a file, pasted text or addresses typed in.
export function withoutLink(org) {
  if (!org || org.demo) return false;
  const base = org.sources?.length ? org.sources[0] : org.source;
  return ['file', 'paste', 'manual'].includes(base?.kind);
}

// Shown already (`ids`), without being a popup of its own: a setup made without a link needs no such advice right away.
export function promptNoted(value, ids, now = Date.now()) {
  const { at, shown } = promptsOf(value);
  return { at, shown: { ...Object.fromEntries(Object.entries(shown).filter(([, x]) => now - x < KEEP_MS)), ...Object.fromEntries(ids.map((id) => [id, now])) } };
}
export const promptShown = (value, ids, now = Date.now()) => ({ ...promptNoted(value, ids, now), at: now });

// No other popup in the last day.
export const promptFree = (value, now = Date.now()) => passed(promptsOf(value).at, GAP_MS, now);

export const givenId = (link) => `given:${link}`;

// The popup due: { kind, ids, links } or null. `links`: ui/org-links.js linksWithState()'s, [{ source, record }].
// `given`: the link IT gave and that is not used yet (lib/org-policy.js), proposed instead of the advice to ask for one.
export function linkPromptDue({ org, links, prompts, given = '', now = Date.now() }) {
  if (!org || org.demo || !promptFree(prompts, now)) return null;
  const { shown } = promptsOf(prompts);
  for (const kind of NEEDS) {
    const list = links.filter((l) => l.record?.need === kind);
    const due = list.filter((l) => passed(shown[`${kind}:${l.source.url}`], NEED_MS, now));
    // A key opens one link's settings; the others are one question for all of them.
    if (due.length) return { kind, links: kind === 'key' ? due.slice(0, 1) : list, ids: (kind === 'key' ? due.slice(0, 1) : list).map((l) => `${kind}:${l.source.url}`) };
  }
  if (given) return passed(shown[givenId(given)], NONE_MS, now) ? { kind: 'given', ids: [givenId(given)], links: [], link: given } : null;
  return withoutLink(org) && !linksUsed(org).some((s) => s.role === 'base') && passed(shown.none, NONE_MS, now) ? { kind: 'none', ids: ['none'], links: [] } : null;
}
