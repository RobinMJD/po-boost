// A page of another site in a new tab, PO Boost staying where it is; in the demo, its made-up addresses are said to lead
// nowhere instead (lib/demo/guard.js). None once another person is signed in (1.100): what led to it was not for them.
import { demoAddress } from '../lib/demo/guard.js';
import { toast } from './components.js';
import { t } from '../lib/i18n.js';
import { whileOurs } from '../lib/store.js';

export async function openExternal(url, { active = true } = {}) {
  if (demoAddress(url)) {
    toast(t('demo.noLink'), 'info', 5000);
    return undefined;
  }
  return whileOurs(() => (globalThis.chrome?.tabs?.create ? globalThis.chrome.tabs.create({ url, active })
    : globalThis.open?.(url, '_blank', 'noopener,noreferrer'))).catch(() => undefined);
}
