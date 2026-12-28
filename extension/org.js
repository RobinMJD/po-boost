// The organization settings this page works with (lib/org-config.js, 1.64), read once as it starts: saved in this
// browser by the setup (views/setup.js), else the ones a development build carries (config.js). They tell the VDoc
// pages (lib/vdoc/settings.js) and the starter line lists (lib/talentia/line-seed.js) before anything uses them.
import { CONFIG } from './config.js';
import { ORG_KEY, storedOrgSettings, lineSeedsOf, vdocOrdersUrl } from './lib/org-config.js';
import { setVdocSettings } from './lib/vdoc/settings.js';
import { setLineSeeds } from './lib/talentia/line-seed.js';
import { setOrgDefaults } from './lib/org-defaults.js';
import { setDayRateRange } from './lib/companion-days.js';
import { setInvoiceLinks } from './lib/order-history.js';
import { useDemoArea, KEYS } from './lib/store.js';

// Development builds talk to the local mock (http: CONFIG.insecure, dev/scripts/build-dev.mjs); a released PO Boost only
// to https addresses.
export const INSECURE = CONFIG.environment === 'development' || CONFIG.insecure === true;

async function read() {
  let saved = null;
  try {
    saved = (await globalThis.chrome?.storage?.local?.get(ORG_KEY))?.[ORG_KEY] ?? null;
  } catch { /* no storage: as without settings */ }
  return storedOrgSettings(saved, { insecure: INSECURE }) || (CONFIG.org ? storedOrgSettings({ ...CONFIG.org, source: { kind: 'build' } }, { insecure: INSECURE }) : null);
}

export const ORG = await read();
if (ORG) {
  setVdocSettings(ORG.vdoc);
  setLineSeeds(lineSeedsOf(ORG));
  // The organization's defaults of the receipts settings (1.69): what applies until the user chooses.
  setOrgDefaults(ORG.receipts);
  setDayRateRange(ORG.receipts?.dayRateRange);
  // The invoice capture services an invoice's file may be opened in (1.81): none unless the settings name one.
  setInvoiceLinks(ORG.invoiceLinks);
  // The demo's data never mixes with the user's own: it lives in this page, with the demo's templates (lib/store.js).
  if (ORG.demo) {
    const { DEMO_TEMPLATES } = await import('./lib/demo/scenario.js');
    // In the language chosen before it (the first setup screen asks for one).
    const lang = (await globalThis.chrome?.storage?.local?.get(KEYS.settings).catch(() => null))?.[KEYS.settings]?.lang;
    await useDemoArea({ seed: { [KEYS.templates]: DEMO_TEMPLATES, ...(lang ? { [KEYS.settings]: { lang } } : {}) }, kept: [KEYS.settings] });
  }
}

// What the pages use: Talentia's and VDoc's addresses for these settings.
export const APP_CONFIG = ORG ? Object.freeze({
  environment: CONFIG.environment,
  demo: ORG.demo === true,
  baseUrl: ORG.talentia.url,
  signInName: ORG.talentia.signInName,
  vdocBaseUrl: ORG.vdoc?.url || '',
  vdocOrdersUrl: vdocOrdersUrl(ORG.vdoc),
  org: ORG,
}) : null;
