import { CONFIG } from './config.js';
import { headerRules, HEADER_RULE_ID, VDOC_RULE_ID } from './lib/net-rules.js';
import { ORG_KEY, storedOrgSettings, vdocOrdersUrl } from './lib/org-config.js';

const APP_URL = chrome.runtime.getURL('app.html');
const INSECURE = CONFIG.environment === 'development' || CONFIG.insecure === true;

// The organization settings saved by the setup (lib/org-config.js), else a development build's; null before the setup.
async function organization() {
  const saved = (await chrome.storage.local.get(ORG_KEY))[ORG_KEY] ?? null;
  return storedOrgSettings(saved, { insecure: INSECURE }) || (CONFIG.org ? storedOrgSettings({ ...CONFIG.org, source: { kind: 'build' } }, { insecure: INSECURE }) : null);
}

// PO Boost's own requests to Talentia and VDoc, as the application's pages send them (lib/net-rules.js), for the
// organization's addresses; none before the setup or in the demo (nothing is sent anywhere).
async function installHeaderRules() {
  const org = await organization().catch(() => null);
  const addRules = org && !org.demo
    ? headerRules({ baseUrl: org.talentia.url, vdocBaseUrl: org.vdoc?.url || '', vdocOrdersUrl: vdocOrdersUrl(org.vdoc) }, chrome.runtime.id)
    : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [HEADER_RULE_ID, VDOC_RULE_ID], addRules });
}

async function openApp() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const existing = contexts.find((c) => c.documentUrl && c.documentUrl.startsWith(APP_URL));
  if (existing && existing.tabId > 0) {
    await chrome.tabs.update(existing.tabId, { active: true });
    if (existing.windowId > 0) await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: APP_URL });
}

chrome.action.onClicked.addListener(() => { openApp(); });

chrome.runtime.onInstalled.addListener(async (details) => {
  await installHeaderRules();
  if (details.reason === 'install') openApp();
});

chrome.runtime.onStartup.addListener(() => { installHeaderRules(); });

// New settings (the setup, Settings & help): the rules follow at once.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[ORG_KEY]) installHeaderRules();
});
