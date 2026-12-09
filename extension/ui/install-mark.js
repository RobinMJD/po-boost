// The page of a local copy (1.66, lib/install.js): marked so before anything is drawn (boot.js), the setup and the demo
// included. The html element's `data-install` ('local' | 'store') says it (ui/dom.js logo, app.js's "Local" tag by the
// version follow it), and the tab's icons are the local ones.
import { variantOf, localIconOf } from '../lib/install.js';

export async function markInstall() {
  let variant = 'store';
  try {
    variant = variantOf((await globalThis.chrome?.management?.getSelf?.())?.installType);
  } catch { /* not said: as the store's */ }
  document.documentElement.dataset.install = variant;
  if (variant === 'local') {
    for (const link of document.querySelectorAll('link[rel~="icon"]')) link.setAttribute('href', localIconOf(link.getAttribute('href')));
  }
  return variant;
}

export const isLocal = () => document.documentElement.dataset.install === 'local';
