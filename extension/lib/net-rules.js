// The network rules PO Boost installs (background.js, declarativeNetRequest): its own requests to Talentia and VDoc carry
// the Origin and Referer of the application's own pages, so server-side origin checks behave as for the normal UI. Only
// PO Boost's requests (initiator: its extension id), only XHR/fetch, only Talentia's paths PO Boost calls, VDoc's pages
// (GET) and the one address its forms are posted to (POST): no other site, page, extension or request is touched. Pure:
// checked by tests and by the release.
export const HEADER_RULE_ID = 1;
export const VDOC_RULE_ID = 2;
export const VDOC_POST_RULE_ID = 3;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const headerRule = (id, priority, extensionId, origin, referer, condition) => ({
  id,
  priority,
  action: {
    type: 'modifyHeaders',
    requestHeaders: [
      { header: 'Origin', operation: 'set', value: origin },
      { header: 'Referer', operation: 'set', value: referer },
    ],
  },
  condition: { initiatorDomains: [extensionId], resourceTypes: ['xmlhttprequest'], ...condition },
});

// The rules for `config` ({ baseUrl, vdocBaseUrl, vdocOrdersUrl }: the organization settings, lib/org-config.js) and this
// extension's id.
export function headerRules(config, extensionId) {
  if (!/^[a-p]{32}$/.test(String(extensionId || ''))) throw new Error('not an extension id');
  const origin = new URL(config.baseUrl).origin;
  // Finance (/talentiafinance/) and its portal (/talentiaAdmin/).
  const rules = [headerRule(HEADER_RULE_ID, 1, extensionId, origin, `${origin}/talentiafinance/`, { regexFilter: `^${escapeRegex(origin)}/(talentiafinance|talentiaAdmin)/` })];
  if (config.vdocBaseUrl) {
    // VDoc only: its pages read (GET, /vdoc/), and its forms posted to /vdoc/navigation alone (POST: the list's group and
    // the order's e-mail, lib/vdoc/). They also hold when VDoc shares Talentia's host (development mock).
    const vdoc = new URL(config.vdocBaseUrl).origin;
    const referer = config.vdocOrdersUrl || `${vdoc}/vdoc/`;
    rules.push(headerRule(VDOC_RULE_ID, 2, extensionId, vdoc, referer, { urlFilter: `|${vdoc}/vdoc/`, requestMethods: ['get'] }),
      headerRule(VDOC_POST_RULE_ID, 2, extensionId, vdoc, referer, { urlFilter: `|${vdoc}/vdoc/navigation|`, requestMethods: ['post'] }));
  }
  return rules;
}
