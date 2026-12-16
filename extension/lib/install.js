// Where PO Boost comes from (1.66): loaded unpacked, in developer mode (chrome.management.getSelf: installType
// 'development'), it is a local copy (a developer's, or a release ZIP unpacked) and says so everywhere it can: the toolbar icon
// on amber with a "DEV" tag (icons/dev/, dev/scripts/dev-icons.mjs), its tooltip, the tab's icon, the menu's logo and a
// "Local" tag by the version. Installed from the store ('normal'), or by another program ('sideload'), never. Not the
// build's environment: a release ZIP unpacked is local too. Pure.
export const VARIANTS = Object.freeze(['store', 'local']);
// A local copy reloaded from its files (1.73, app.js): the page to open again once it is back ({ hash, at }), kept briefly.
export const RELOAD_REOPEN = 'reloadReopen';
export const RELOAD_REOPEN_MS = 60 * 1000;
export const variantOf = (installType) => (installType === 'development' ? 'local' : 'store');

// The toolbar icon of a local copy, every size (chrome.action.setIcon; the extensions page keeps the manifest's).
export const LOCAL_ICONS = Object.freeze({ 16: 'icons/dev/icon16.png', 32: 'icons/dev/icon32.png', 48: 'icons/dev/icon48.png', 128: 'icons/dev/icon128.png' });
// The tab's icon and the logo of a local copy.
export const LOCAL_LOGO = 'icons/dev/logo.svg';
export const localIconOf = (href) => String(href || '').replace(/^icons\/(icon\d+\.png)/, 'icons/dev/$1');

// The toolbar's tooltip of a local copy: "PO Boost (local) — " before what it says (the counts, lib/badge.js, or its
// usual "Open PO Boost").
const NAME = 'PO Boost';
const LOCAL_NAME = 'PO Boost (local)';
export function localTitle(title) {
  const text = String(title || '').trim();
  if (text.startsWith(LOCAL_NAME)) return text;
  if (text.startsWith(`${NAME} — `)) return `${LOCAL_NAME} — ${text.slice(NAME.length + 3)}`;
  return text ? `${LOCAL_NAME} — ${text}` : LOCAL_NAME;
}
export const titleFor = (title, variant) => (variant === 'local' ? localTitle(title) : String(title || ''));
