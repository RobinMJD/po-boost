// The configuration link and its key given by the organization's IT through the browser's policies (1.96,
// managed-schema.json): the users have nothing to paste. Read from the browser each time, never saved with the settings;
// the browser still asks the user to allow the link's site, which no policy can do for an optional site.
import { settingsLinkOf, sameFile } from './org-config.js';
import { layersOf } from './org-merge.js';

const textOf = (v) => (typeof v === 'string' ? v.trim() : '');

// { given, link, key }: `given` as IT wrote it, `link` the same as PO Boost uses it ('' when it cannot be one).
export function policyOf(value, { insecure = false } = {}) {
  const given = textOf(value?.configurationLink);
  return { given, link: (given && settingsLinkOf(given, { insecure }).url?.toString()) || '', key: textOf(value?.configurationKey) };
}

// `managed`: chrome.storage.managed, which refuses where no policy exists.
export async function readPolicy(managed, options) {
  try {
    return policyOf(await managed.get(['configurationLink', 'configurationKey']), options);
  } catch {
    return policyOf(null);
  }
}

const baseLinkOf = (org) => {
  const base = org && !org.demo ? layersOf(org, null)[0]?.source : null;
  return base?.kind === 'link' ? base.url || '' : '';
};

// The policy's link once the main settings came from it: `adopted` (kept in orgLinks) still names it after the settings
// moved to another link by themselves. The same file with another access is the same link.
export const adoptedLink = (org, policy, adopted = '') => (policy.link && sameFile(baseLinkOf(org), policy.link) ? policy.link : adopted);

// The policy's link when the settings in use did not come from it, else ''.
export const linkWaiting = (org, policy, adopted = '') => (org && !org.demo && policy.link && adoptedLink(org, policy, adopted) !== policy.link ? policy.link : '');
