// The organization settings of the mock (extension/lib/org-config.js): what a development build carries (dev/scripts/
// build-dev.mjs), what the demo uses, and what tests give PO Boost. Every value is the mock's own, made up.
import { VDOC, VDOC_STATES, VDOC_INVOICES } from './vdoc.js';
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

// The demo's article guide (format 2, 1.88, lib/org-config.js articleGuide): made-up budget headings and categories for
// some of its articles, for its first company; the others have none, as in an organization's.
export const DEMO_ARTICLE_GUIDE = deepFreeze({
  title: 'Budget categories (demo)',
  source: 'Controlling, demo mapping v1',
  companies: [D.COMPANIES[0].ukCode],
  articles: [
    { article: 'TEST-CATEGORY', category: 'TEST-CAT-01', heading: '7.1 Fees, IT', description: 'Software development, IT consulting and support by external providers, billed by the day or by the project.' },
    { article: 'HONO_AUDIT_ART', category: 'TEST-CAT-02', heading: '7.2 Fees, audit and legal', description: 'Statutory and internal audit fees.' },
    { article: 'HONO_JUR_ART', category: 'TEST-CAT-02', heading: '7.2 Fees, audit and legal', description: 'Lawyers, notaries and legal advice.' },
    { article: 'HONO_CONS_ART', category: 'TEST-CAT-03', heading: '7.3 Fees, consulting', description: 'Management and strategy consulting, not IT.' },
    { article: 'TELECO_GEN_ART', category: 'TEST-CAT-10', heading: '4.1 Telecoms', description: 'Mobile and fixed lines, data links.' },
    { article: 'IMMOIN_GEN_ART', category: 'TEST-CAT-20', heading: '2.1 IT equipment (capex)', description: 'Laptops, servers and network devices above the capitalization threshold.' },
    { article: 'FOURNI_GEN_ART', heading: '5.1 Office supplies' },
    { article: 'TEST-ARTICLE', category: 'TEST-CAT-99', heading: '9.9 Test heading', description: 'A made-up article for tests.' },
  ],
});

// `companion`: a companion service (format 2, 1.69), or none; `receipts`: the receipts' defaults (format 2, 1.69), or none;
// `services`: the services (format 2, 1.74), or none; `revision`: the settings' revision, or none; `invoiceLinks`: the
// invoice capture services (format 2, 1.81), the mock's made-up one unless none (null); `articleGuide` (1.88): an
// article guide (DEMO_ARTICLE_GUIDE), or none; `invoices` (1.95): VDoc's invoice table (vdoc.invoices); `attributes`
// (1.97): the attributes of POs (lib/org-config.js DEMO_ATTRIBUTES), or none.
export function mockOrganization(origin, {
  lineLists = DEFAULT_LISTS, companion = null, receipts = null, services = null, revision = null, invoiceLinks = DEMO_INVOICE_LINKS, articleGuide = null, invoices = false, attributes = null,
} = {}) {
  return {
    format: 'po-boost-organization',
    version: companion || receipts || services || revision != null || invoiceLinks || articleGuide || attributes ? 2 : 1,
    ...(revision != null ? { revision } : {}),
    name: 'ACME (mock)',
    talentia: { url: origin, signInName: MOCK_SIGN_IN },
    vdoc: {
      url: origin, ordersApp: VDOC.app.split('/').pop(), process: VDOC.process, listBlock: VDOC.listBlock, tasksBlock: VDOC.tasksBlock,
      listTitle: VDOC.listTitle, tasksTitle: VDOC.tasksTitle, approvedState: VDOC_STATES.mail, sentState: VDOC_STATES.sent, mailWord: 'mail',
      ...(invoices ? { invoices: (({ scope, table, poColumn, linkColumn, payments }) => ({ scope, table, poColumn, linkColumn, payments: { ...payments } }))(VDOC_INVOICES) } : {}),
    },
    lineLists,
    ...(companion ? { companion } : {}),
    ...(receipts ? { receipts } : {}),
    ...(services ? { services } : {}),
    ...(invoiceLinks ? { invoiceLinks: structuredClone(invoiceLinks) } : {}),
    ...(articleGuide ? { articleGuide: structuredClone(articleGuide) } : {}),
    ...(attributes ? { attributes: structuredClone(attributes) } : {}),
  };
}
