// The organization settings of the mock (extension/lib/org-config.js): what a development build carries (dev/scripts/
// build-dev.mjs), what the demo uses, and what tests give PO Boost. Every value is the mock's own, made up.
import { VDOC, VDOC_STATES } from './vdoc.js';
import * as D from './data.js';
import { DEMO_INVOICE_LINKS } from '../org-config.js';

// The mock's Talentia sign-in name (/talentiaAuth/sso/{name}/login).
export const MOCK_SIGN_IN = 'acme';

// Starter line lists (lib/org-config.js lineLists) as the mock's Talentia offers them for its first company and nature
// AUTRE: its categories, the subcategories of HONORAIRE, the item of HONO_IT (with its account) and its units.
const deepFreeze = (value) => {
  if (value && typeof value === 'object') Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
};
const LIST = { company: D.COMPANIES[0].ukCode, nature: 'AUTRE', seenAt: '2026-11-20T08:00:00.000Z' };
export const DEFAULT_LISTS = deepFreeze([
  { ...LIST, field: 'category', items: D.CATEGORIES.filter((c) => c.natures.includes(LIST.nature)).map((c) => [c.code, c.label]) },
  { ...LIST, field: 'subcategory', category: 'HONORAIRE', items: D.SUBCATEGORIES.filter((s) => s.category === 'HONORAIRE').map((s) => [s.code, s.label]) },
  { ...LIST, field: 'item', category: 'HONORAIRE', subcategory: 'HONO_IT', items: D.ARTICLES.filter((a) => a.subcategory === 'HONO_IT').map((a) => [a.code, a.label, a.account]) },
  { ...LIST, field: 'unit', items: D.UNITS.map((u) => [u.ukCode, u.libelleUniteOeuvre]) },
]);

// `companion`: a companion service (format 2, 1.69), or none; `receipts`: the receipts' defaults (format 2, 1.69), or none;
// `services`: the services (format 2, 1.74), or none; `revision`: the settings' revision, or none; `invoiceLinks`: the
// invoice capture services (format 2, 1.81), the mock's made-up one unless none (null).
export function mockOrganization(origin, { lineLists = DEFAULT_LISTS, companion = null, receipts = null, services = null, revision = null, invoiceLinks = DEMO_INVOICE_LINKS } = {}) {
  return {
    format: 'po-boost-organization',
    version: companion || receipts || services || revision != null || invoiceLinks ? 2 : 1,
    ...(revision != null ? { revision } : {}),
    name: 'ACME (mock)',
    talentia: { url: origin, signInName: MOCK_SIGN_IN },
    vdoc: {
      url: origin, ordersApp: VDOC.app.split('/').pop(), process: VDOC.process, listBlock: VDOC.listBlock, tasksBlock: VDOC.tasksBlock,
      listTitle: VDOC.listTitle, tasksTitle: VDOC.tasksTitle, approvedState: VDOC_STATES.mail, sentState: VDOC_STATES.sent, mailWord: 'mail',
    },
    lineLists,
    ...(companion ? { companion } : {}),
    ...(receipts ? { receipts } : {}),
    ...(services ? { services } : {}),
    ...(invoiceLinks ? { invoiceLinks: structuredClone(invoiceLinks) } : {}),
  };
}
