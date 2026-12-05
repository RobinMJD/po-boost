// A page of another site in a new tab, PO Boost staying where it is; in the demo, its made-up addresses are said to lead
// nowhere instead (lib/demo/guard.js).
import { demoAddress } from '../lib/demo/guard.js';
import { toast } from './components.js';
import { t } from '../lib/i18n.js';

export function openExternal(url, { active = true } = {}) {
  if (demoAddress(url)) {
    toast(t('demo.noLink'), 'info', 5000);
    return undefined;
  }
  if (globalThis.chrome?.tabs?.create) return globalThis.chrome.tabs.create({ url, active });
  return globalThis.open?.(url, '_blank', 'noopener,noreferrer');
}
