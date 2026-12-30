// Organization settings (1.64, extension/lib/org-config.js): what ties PO Boost to one organization, loaded from a file,
// a link or typed in, checked before it is used, and exported for colleagues.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseOrgSettings, exportOrgSettings, formatOrgSettings, storedOrgSettings, addressOf, orgOrigins, lineSeedsOf, vdocOrdersUrl,
  isTalentiaCloud, demoOrgSettings, DEMO_ORIGIN, MAX_ORG_BYTES, plainHost, settingsLinkOf, shownLink, sameFile, DEMO_INVOICE_LINKS, DEMO_ATTRIBUTES,
} from '../../../extension/lib/org-config.js';
import { sensitiveOrgChanges } from '../../../extension/lib/org-merge.js';
import { setVdocSettings, vdocDocumentPath, vdocListPath, isFinalVdocState, isMailVdocStage } from '../../../extension/lib/vdoc/settings.js';
import { setLineSeeds, seededLineList, lineListKey } from '../../../extension/lib/talentia/line-seed.js';
import { ssoLoginUrl } from '../../../extension/lib/talentia/client.js';

const SAMPLE = readFileSync(new URL('../../../docs/organization-settings.sample.json', import.meta.url), 'utf8');
const minimal = { talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' } };
const keys = (r) => (r.problems || []).map((p) => p.key);
const vdocOk = { url: 'https://vdoc.example', ordersApp: 'orders', process: 'P', listBlock: 'L', listTitle: 'T', sentState: 'Order sent' };

describe('a settings link with an access of its own (1.96)', () => {
  const link = 'https://files.example.test/po-boost/settings.json';

  it('is shown without its query, never as given when it is not an address', () => {
    assert.equal(shownLink(`${link}?sv=1&sig=made-up-one#x`), `${link}?…`);
    assert.equal(shownLink(link), link);
    assert.equal(shownLink(`${link}#sig=made-up-one`), link);
    for (const bad of ['not a link?sig=made-up-one', '', undefined]) assert.equal(shownLink(bad), '');
  });

  it('gives the same file whatever its access, not another file named by its query', () => {
    assert.ok(sameFile(`${link}?sig=made-up-one`, `${link}?se=2027-01-01&sig=made-up-two`));
    assert.ok(sameFile(link, `${link}?sig=made-up-one`));
    assert.ok(sameFile(`${link}?id=1&sig=made-up-one`, `${link}?sig=made-up-two&ID=1`));
    for (const other of [`${link}?id=2`, 'https://files.example.test/other.json', 'https://other.example.test/po-boost/settings.json']) assert.equal(sameFile(`${link}?id=1`, other), false, other);
    assert.equal(sameFile('', ''), true);
    assert.equal(sameFile('x', 'y'), false);
  });
});

describe('organization settings', () => {
  it('reads the documented sample: addresses as origins, VDoc names, starter lists', () => {
    const { settings, problems } = parseOrgSettings(SAMPLE, { source: { kind: 'file', label: 'sample.json' } });
    assert.equal(problems, undefined);
    assert.equal(settings.talentia.url, 'https://yourcompany.finance.talentiacloud.com');
    assert.equal(settings.vdoc.listBlock, 'OrdersList');
    assert.deepEqual(orgOrigins(settings), ['https://yourcompany.finance.talentiacloud.com', 'https://vdoc-yourcompany.fr.saas-talentia.eu']);
    assert.equal(vdocOrdersUrl(settings.vdoc), 'https://vdoc-yourcompany.fr.saas-talentia.eu/vdoc/easysite/workplace/applications/purchase-orders/index?block=OrdersList');
    assert.deepEqual(settings.source, { kind: 'file', label: 'sample.json', url: '', at: settings.source.at });
    // Exported as it was given, and read again the same.
    const again = parseOrgSettings(formatOrgSettings(exportOrgSettings(settings)));
    assert.deepEqual(exportOrgSettings(again.settings), exportOrgSettings(settings));
    assert.equal(exportOrgSettings(settings).source, undefined, 'where this browser got them stays here');
  });

  it('keeps only an address\'s origin, https only, and takes the sign-in name from a pasted sign-in link', () => {
    assert.deepEqual(addressOf('https://acme.finance.talentiacloud.com/talentiafinance/dashboard.jsp?x=1'), { origin: 'https://acme.finance.talentiacloud.com', signInName: '' });
    assert.deepEqual(addressOf('acme.finance.talentiacloud.com'), { origin: 'https://acme.finance.talentiacloud.com', signInName: '' });
    assert.equal(addressOf('https://acme.finance.talentiacloud.com/talentiaAuth/sso/acme-fr/login?url=x').signInName, 'acme-fr');
    // With credentials (written in two parts: the hygiene test reads "pw@host" as an e-mail address).
    const host = 'acme.finance.talentiacloud.com';
    for (const bad of ['http://acme.finance.talentiacloud.com', `https://user:pw@${host}`, 'javascript:alert(1)', 'ftp://x', '', 42]) {
      assert.equal(addressOf(bad), null, String(bad));
    }
    assert.equal(addressOf('http://127.0.0.1:8787', { insecure: true }).origin, 'http://127.0.0.1:8787', 'development builds only');
    const fromLink = parseOrgSettings({ talentia: { url: 'https://acme.finance.talentiacloud.com/talentiaAuth/sso/acme/login' } });
    assert.equal(fromLink.settings.talentia.signInName, 'acme');
    assert.equal(isTalentiaCloud('https://acme.finance.talentiacloud.com'), true);
    assert.equal(isTalentiaCloud('https://talentiacloud.com.evil.example'), false);
  });

  it('says what is wrong instead of using settings it does not understand', () => {
    assert.deepEqual(keys(parseOrgSettings('{not json')), ['org.err.json']);
    assert.deepEqual(keys(parseOrgSettings('[]')), ['org.err.notSettings']);
    assert.deepEqual(keys(parseOrgSettings({ format: 'something-else', ...minimal })), ['org.err.notSettings']);
    assert.deepEqual(keys(parseOrgSettings({ version: 3, ...minimal })), ['org.err.version']);
    assert.deepEqual(keys(parseOrgSettings('x'.repeat(MAX_ORG_BYTES + 1))), ['org.err.tooLarge']);
    assert.deepEqual(keys(parseOrgSettings({ talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'a/b' } })), ['org.err.signInName']);
    assert.deepEqual(keys(parseOrgSettings({ talentia: { signInName: 'acme' } })), ['org.err.talentiaUrl']);
    assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { url: 'https://vdoc.example', ordersApp: 'orders', process: 'P', listBlock: 'L' } })),
      ['org.err.vdocLabel', 'org.err.vdocLabel'], 'list title and sent state are needed');
    assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, ordersApp: '../x' } })), ['org.err.vdocName'], 'never a path');
    assert.deepEqual(keys(parseOrgSettings({ ...minimal, lineLists: [{ company: '999001', nature: 'OTHER', field: 'item', category: 'C', items: [['I', 'Item']] }] })),
      ['org.err.listParent']);
    assert.deepEqual(keys(parseOrgSettings({ ...minimal, lineLists: [{ company: '999001', nature: 'OTHER', field: 'colour', items: [['I', 'Item']] }] })), ['org.err.listField']);
    // Names every object has (1.64.1): not a field either.
    for (const field of ['constructor', '__proto__', 'toString']) {
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, lineLists: [{ company: '999001', nature: 'OTHER', field, items: [['I', 'Item']] }] })), ['org.err.listField'], field);
    }
    // What is stored is checked again as it is read.
    assert.equal(storedOrgSettings({ talentia: { url: 'http://acme.example', signInName: 'acme' } }), null);
    assert.equal(storedOrgSettings(null), null);
  });

  it('demo settings point nowhere real', () => {
    const base = { talentia: { url: DEMO_ORIGIN, signInName: 'acme' }, vdoc: { ...vdocOk, url: DEMO_ORIGIN } };
    const demo = demoOrgSettings(base);
    assert.equal(demo.demo, true);
    assert.equal(demo.source.kind, 'demo');
    assert.equal(new URL(DEMO_ORIGIN).hostname.endsWith('.invalid'), true);
    assert.equal(storedOrgSettings(demo).demo, true);
    // Never the demo at a real address, nor its VDoc.
    assert.equal(demoOrgSettings({ ...base, talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' } }), null);
    assert.equal(storedOrgSettings({ ...demo, vdoc: { ...demo.vdoc, url: 'https://vdoc.example' } }), null);
  });

  it('gives VDoc its pages and states, and the line lookups their starter lists', () => {
    const { settings } = parseOrgSettings(SAMPLE);
    setVdocSettings(settings.vdoc);
    try {
      assert.equal(vdocListPath(), '/vdoc/easysite/workplace/applications/purchase-orders/index');
      assert.equal(vdocDocumentPath(42), '/vdoc/easysite/workplace/applications/purchase-orders/PurchaseProcess/edit-document/42');
      assert.equal(isFinalVdocState('Order EMAIL sent'), true, 'case aside');
      assert.equal(isMailVdocStage({ state: 'Order approved', step: '' }), true);
      assert.equal(isMailVdocStage({ state: 'Waiting', step: 'Prepare the email' }), true);
      assert.equal(isMailVdocStage({ state: 'Order email sent' }), false, 'sent: done');
    } finally {
      setVdocSettings(null);
    }
    assert.equal(isFinalVdocState('Order email sent'), false, 'without settings: no VDoc');
    setLineSeeds(lineSeedsOf(settings));
    try {
      const items = seededLineList(lineListKey('999001', 'OTHER', 'fkArticle', { fkCategorie: 'CONSULTING', fkFamille: 'CONS_IT' }));
      assert.deepEqual(items.items, [{ code: 'ITSERVICES', label: 'IT services', account: '000000', unit: '' }]);
      assert.deepEqual(seededLineList(lineListKey('999001', 'OTHER', 'fkUniteOeuvre')).items.map((u) => u.code), ['D', 'H', 'U']);
      assert.equal(seededLineList(lineListKey('999002', 'OTHER', 'fkUniteOeuvre')), null);
    } finally {
      setLineSeeds({});
    }
  });

  it('names one site only: never a wildcard, an encoded one or a trailing dot (1.64.4)', () => {
    for (const bad of ['https://*', 'https://*.example.com', 'https://*.talentiacloud.com', 'https://%2A.evil.example', 'https://%2a.evil.example',
      'https://acme.finance.talentiacloud.com.', 'https://a..example.com']) {
      assert.equal(addressOf(bad), null, bad);
      assert.deepEqual(keys(parseOrgSettings({ talentia: { url: bad, signInName: 'acme' } })), ['org.err.talentiaUrl'], bad);
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, url: bad } })), ['org.err.vdocUrl'], bad);
    }
    assert.equal(addressOf('https://[2001:db8::1]:8443/x').origin, 'https://[2001:db8::1]:8443', 'IPv6');
    assert.equal(addressOf('https://xn--bcher-kva.example').origin, 'https://xn--bcher-kva.example', 'an international name');
    assert.equal(addressOf('https://bücher.example').origin, 'https://xn--bcher-kva.example', 'written as people do');
    assert.equal(addressOf('https://10.0.0.12').origin, 'https://10.0.0.12');
    assert.deepEqual([plainHost('*'), plainHost('a.*'), plainHost('%2a.x'), plainHost(''), plainHost('x.'), plainHost('[::1]'), plainHost('acme-1.example')],
      [false, false, false, false, false, true, true]);
  });

  it('reads a settings link only outside Talentia\'s and VDoc\'s applications, on any site (1.64.4)', () => {
    const app = (raw) => settingsLinkOf(raw).problem?.key;
    for (const raw of [
      'https://acme.finance.talentiacloud.com/talentiafinance/receipt/cancel?id=1',
      'https://acme.finance.talentiacloud.com/TalentiaAdmin/portal',
      'https://acme.finance.talentiacloud.com/talentiaAuth/sso/acme/login',
      'https://vdoc-acme.fr.saas-talentia.eu/vdoc/easysite/workplace/x',
      'https://files.example.com/VDOC',
      'https://files.example.com/%76doc/x',
      'https://files.example.com/%2574alentiafinance/x',
      'https://files.example.com/x/..%2F/vdoc/x',
      'https://files.example.com/x/%2e%2e/talentiaFinance/x',
      'https://files.example.com//vdoc/x',
      'https://files.example.com/talentiaAuth;v=1/sso',
    ]) assert.equal(app(raw), 'org.err.urlApp', raw);
    for (const raw of ['http://files.example.com/s.json', 'https://*.example.com/s.json', 'https://%2a.example.com/s.json', 'ftp://files.example.com/s.json', 'not a link', '']) {
      assert.equal(app(raw), 'org.err.url', raw);
    }
    assert.equal(settingsLinkOf('https://intranet.example.com/finance/vdoc/po-boost.json').url.pathname, '/finance/vdoc/po-boost.json', 'a folder of that name elsewhere');
    assert.equal(settingsLinkOf('https://acme.finance.talentiacloud.com/po-boost.json').url.host, 'acme.finance.talentiacloud.com', 'beside them');
    assert.equal(settingsLinkOf('http://127.0.0.1:8787/org.json', { insecure: true }).url.port, '8787', 'development builds');
  });

  it('never takes a VDoc name for a path, nor a state too short to name one (1.64.4)', () => {
    for (const ordersApp of ['.', '..', '...', 'a/b', 'a\\b']) {
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, ordersApp } })), ['org.err.vdocName'], ordersApp);
    }
    assert.equal(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, ordersApp: 'purchase.orders-1' } }).settings.vdoc.ordersApp, 'purchase.orders-1');
    for (const field of ['sentState', 'approvedState', 'mailWord']) {
      for (const short of ['a', 'é é', ' Ok ']) {
        const r = parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, [field]: short } });
        assert.deepEqual(keys(r), ['org.err.vdocShort'], `${field} ${short}`);
        assert.deepEqual(r.problems[0].params, { field, n: 4 });
      }
    }
    assert.equal(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, mailWord: 'Mail' } }).settings.vdoc.mailWord, 'Mail', 'a word of four');
    assert.equal(storedOrgSettings({ ...minimal, vdoc: { ...vdocOk, sentState: 'a' } }), null, 'stored before 1.64.4: set up again');
  });

  it('takes a PO as sent on its state only, never on a part of a word (1.64.4)', () => {
    setVdocSettings({ ...vdocOk, sentState: 'Mail Commande envoyé', approvedState: 'Commande validée', mailWord: 'mail' });
    try {
      assert.equal(isFinalVdocState('Mail Commande envoyé'), true);
      assert.equal(isFinalVdocState('  MAIL  commande ENVOYE '), true, 'accents, case and spacing aside');
      assert.equal(isFinalVdocState('Mail Commande envoyé (relance)'), true, 'followed by another word');
      assert.equal(isFinalVdocState('Mail Commande envoyé - 2'), true);
      assert.equal(isFinalVdocState('Mail Commande envoyées'), false, 'a longer word');
      assert.equal(isFinalVdocState('Préparation Mail Commande envoyé'), false, 'not its start');
      assert.equal(isFinalVdocState('Commande validée'), false);
      assert.equal(isFinalVdocState(''), false);
      setVdocSettings({ ...vdocOk, sentState: 'Etape 1' });
      assert.equal(isFinalVdocState('Etape 10'), false, 'a digit goes on the number');
      // Settings that were never checked (set directly): a state too short is no state.
      setVdocSettings({ ...vdocOk, sentState: 'a' });
      assert.equal(isFinalVdocState('a'), false);
      assert.equal(isFinalVdocState('Attente validation'), false);
    } finally {
      setVdocSettings(null);
    }
  });

  it('signs in through the organization\'s own sign-in name', () => {
    assert.equal(ssoLoginUrl('https://acme.finance.talentiacloud.com/x', 'acme'),
      'https://acme.finance.talentiacloud.com/talentiaAuth/sso/acme/login?url=https://acme.finance.talentiacloud.com/talentiaAdmin/authentification.jsf&http-method=POST');
    assert.throws(() => ssoLoginUrl('https://acme.finance.talentiacloud.com', '../x'));
  });

  it('reads the invoices table only when it names all four fields, and keeps it on export (1.95)', () => {
    const invoices = { scope: 'uril://vdoc/workflowContainer/example', table: 'Invoice follow-up', poColumn: 'PO Number', linkColumn: 'Invoice Number' };
    const { settings, problems } = parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, invoices } });
    assert.deepEqual([settings.vdoc.invoices, problems], [invoices, undefined]);
    assert.deepEqual(parseOrgSettings(formatOrgSettings(exportOrgSettings(settings))).settings.vdoc.invoices, invoices);
    for (const bad of [{ ...invoices, scope: 'uril://vdoc/other/x' }, { ...invoices, table: '' }, { ...invoices, linkColumn: undefined }, 'yes']) {
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, invoices: bad } })), ['org.err.vdocInvoices'], JSON.stringify(bad));
    }
  });

  it('reads the payment columns of the invoices table, and keeps them on export (1.98)', () => {
    const invoices = { scope: 'uril://vdoc/workflowContainer/example', table: 'Invoice follow-up', poColumn: 'PO Number', linkColumn: 'Invoice Number' };
    const payments = { supplierColumn: 'Supplier', amountColumn: 'Amount', currencyColumn: 'Currency', dueDateColumn: 'Due', paymentDateColumn: 'Paid', fiscalYearColumn: 'Year' };
    for (const given of [payments, { ...payments, typeColumn: 'Type' }, { ...payments, entityColumn: 'Entity' }, { ...payments, typeColumn: 'Type', creditNoteTypes: ['Credit note'] }]) {
      const { settings, problems } = parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, invoices: { ...invoices, payments: given } } });
      assert.deepEqual([settings.vdoc.invoices.payments, problems], [given, undefined]);
      assert.deepEqual(parseOrgSettings(formatOrgSettings(exportOrgSettings(settings))).settings.vdoc.invoices.payments, given);
    }
    for (const bad of [{ ...payments, dueDateColumn: '' }, { ...payments, amountColumn: undefined }, { ...payments, creditNoteTypes: ['Credit note'] },
      { ...payments, typeColumn: 'Type', creditNoteTypes: 'Credit note' }, [], 'yes']) {
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, invoices: { ...invoices, payments: bad } } })), ['org.err.vdocPayments'], JSON.stringify(bad));
    }
  });

  it('reads the VDoc labels the settings name otherwise (1.81): known keys only, each a short text', () => {
    assert.equal(parseOrgSettings({ ...minimal, vdoc: vdocOk }).settings.vdoc.labels, undefined, 'none unless said');
    const { settings, problems } = parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, labels: { 'list.costCenter': ' Test  center ', 'later.key': 'x' } } });
    assert.equal(problems, undefined);
    assert.deepEqual(settings.vdoc.labels, { 'list.costCenter': 'Test center' }, 'trimmed, unknown keys dropped');
    assert.deepEqual(parseOrgSettings(formatOrgSettings(exportOrgSettings(settings))).settings.vdoc.labels, settings.vdoc.labels, 'exported and read again');
    for (const bad of [[], 'x', { 'doc.lines': '' }, { 'doc.lines': 'x'.repeat(121) }, { 'doc.lines': { a: 1 } }]) {
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, labels: bad } })), ['org.err.vdocLabels'], JSON.stringify(bad));
    }
  });

  it('reads how supplier e-mails are sent (1.101): a translation tool and ready messages, red when they change', () => {
    assert.equal(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, mail: {} } }).settings.vdoc.mail, undefined, 'none unless said');
    const mail = {
      inVdocOnly: false, translation: { name: ' Translator ', url: 'https://translate.example.com/' },
      templates: [{ lang: 'de', message: ' Guten Tag,\r\n\r\n\u202eBestellung {po}.\r\n{signature} ' }],
    };
    const { settings, problems } = parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, mail } });
    assert.equal(problems, undefined);
    const kept = { translation: { name: 'Translator', url: 'https://translate.example.com/' }, templates: [{ lang: 'de', message: 'Guten Tag,\n\nBestellung {po}.\n{signature}' }] };
    assert.deepEqual(settings.vdoc.mail, kept, 'line breaks kept, invisible marks removed');
    assert.deepEqual(parseOrgSettings(formatOrgSettings(exportOrgSettings(settings))).settings.vdoc.mail, kept, 'exported and read again');
    const only = parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, mail: { inVdocOnly: true } } }).settings;
    assert.deepEqual(only.vdoc.mail, { inVdocOnly: true });
    assert.deepEqual(sensitiveOrgChanges(settings, only), ['vdoc.mail']);
    assert.deepEqual(sensitiveOrgChanges(parseOrgSettings({ ...minimal, vdoc: vdocOk }).settings, only), [], 'sending in VDoc only shares nothing');
    for (const bad of ['x', [], { inVdocOnly: 'yes' }, { translation: { name: 'T', url: 'http://translate.example.com' } }, { translation: { url: 'https://translate.example.com' } },
      { translation: { name: 'T', url: 'https://user@translate.example.com' } }, { templates: 'x' }, { templates: [{ lang: 'German', message: 'x' }] },
      { templates: [{ lang: 'de', message: '' }] }, { templates: [{ lang: 'de', message: 'x'.repeat(4001) }] },
      { templates: [{ lang: 'de', message: 'a' }, { lang: 'de', message: 'b' }] }]) {
      assert.deepEqual(keys(parseOrgSettings({ ...minimal, vdoc: { ...vdocOk, mail: bad } })), ['org.err.vdocMail'], JSON.stringify(bad));
    }
  });

  it('reads the invoice services an invoice may be opened in (1.81): none built in, never Talentia\'s or VDoc\'s sites', () => {
    const v2 = { version: 2, ...minimal, vdoc: vdocOk };
    const inv = { name: 'Invoices', hosts: ['*.Invoices.example.com', 'invoices.example.com'], pathPrefix: '/core/document/view' };
    assert.equal(parseOrgSettings(v2).settings.invoiceLinks, undefined, 'none unless said');
    const { settings, problems } = parseOrgSettings({ ...v2, invoiceLinks: [inv] });
    assert.equal(problems, undefined);
    assert.deepEqual(settings.invoiceLinks, [{ name: 'Invoices', hosts: ['*.invoices.example.com', 'invoices.example.com'], pathPrefix: '/core/document/view/' }]);
    assert.deepEqual(parseOrgSettings(formatOrgSettings(exportOrgSettings(settings))).settings.invoiceLinks, settings.invoiceLinks, 'exported and read again');
    assert.deepEqual(keys(parseOrgSettings({ ...minimal, version: 1, invoiceLinks: [inv] })), ['org.err.invoiceLinksVersion']);
    for (const bad of [
      {}, [{ ...inv, name: '' }], [{ ...inv, hosts: [] }], [{ ...inv, hosts: ['*.com'] }], [{ ...inv, hosts: ['localhost'] }], [{ ...inv, hosts: ['[::1]'] }],
      [{ ...inv, hosts: ['https://invoices.example.com'] }], [{ ...inv, hosts: ['invoices.example.com:8443'] }],
      [{ ...inv, hosts: ['acme.finance.talentiacloud.com'] }], [{ ...inv, hosts: ['*.talentiacloud.com'] }], [{ ...inv, hosts: ['vdoc.example'] }],
      [{ ...inv, pathPrefix: '/talentiafinance/x' }], [{ ...inv, pathPrefix: 'doc' }], [{ ...inv, pathPrefix: '/doc/../x' }], [{ ...inv, pathPrefix: '/doc?x' }],
      Array.from({ length: 6 }, () => inv),
    ]) assert.deepEqual(keys(parseOrgSettings({ ...v2, invoiceLinks: bad })), ['org.err.invoiceLinks'], JSON.stringify(bad));
    // The demo's: a made-up service, at an address that cannot exist.
    assert.deepEqual(demoOrgSettings({ talentia: { url: DEMO_ORIGIN, signInName: 'acme' }, vdoc: { ...vdocOk, url: DEMO_ORIGIN } }).invoiceLinks, DEMO_INVOICE_LINKS);
    assert.ok(DEMO_INVOICE_LINKS.every((l) => l.hosts.every((h) => h.endsWith('.invalid'))));
  });
});

describe('the article guide (1.88)', () => {
  const v2 = { version: 2, ...minimal };
  const row = (article, extra = {}) => ({ article, heading: '7.1 Fees, IT', ...extra });
  const guide = (extra = {}) => ({ title: 'Budget categories', source: 'Controlling, v1', companies: ['999001'], articles: [row('TEST-ARTICLE', { category: 'TEST-CAT-01', description: 'IT services.' })], ...extra });
  const paths = (r) => (r.problems || []).map((p) => `${p.key} ${p.path}`);

  it('is none unless said, and read as given: unknown names ignored, an empty or missing category and description kept empty', () => {
    assert.equal(parseOrgSettings(v2).settings.articleGuide, undefined);
    const { settings, problems } = parseOrgSettings({ ...v2, articleGuide: guide({ extra: 1, articles: [row(' TEST-ARTICLE ', { category: 'TEST-CAT-01', note: 'x' }), row('TEST-OTHER', { category: '' }), row('TEST-THIRD', { description: '' })] }) });
    assert.equal(problems, undefined);
    assert.deepEqual(settings.articleGuide, {
      title: 'Budget categories', source: 'Controlling, v1', companies: ['999001'],
      articles: [
        { article: 'TEST-ARTICLE', category: 'TEST-CAT-01', heading: '7.1 Fees, IT', description: '' },
        { article: 'TEST-OTHER', category: '', heading: '7.1 Fees, IT', description: '' },
        { article: 'TEST-THIRD', category: '', heading: '7.1 Fees, IT', description: '' },
      ],
    });
    const bare = parseOrgSettings({ ...v2, articleGuide: { articles: [row('TEST-ARTICLE')] } }).settings.articleGuide;
    assert.deepEqual(bare, { title: '', source: '', companies: [], articles: [{ article: 'TEST-ARTICLE', category: '', heading: '7.1 Fees, IT', description: '' }] }, 'no companies: all');
  });

  it('is exported as given (empty values left out) and read again the same', () => {
    const { settings } = parseOrgSettings({ ...v2, articleGuide: guide({ articles: [row('TEST-ARTICLE', { category: 'TEST-CAT-01', description: 'IT services.' }), row('TEST-OTHER')] }) });
    const out = exportOrgSettings(settings);
    assert.equal(out.version, 2);
    assert.deepEqual(out.articleGuide.articles, [{ article: 'TEST-ARTICLE', category: 'TEST-CAT-01', heading: '7.1 Fees, IT', description: 'IT services.' }, { article: 'TEST-OTHER', heading: '7.1 Fees, IT' }]);
    assert.deepEqual(parseOrgSettings(formatOrgSettings(out)).settings.articleGuide, settings.articleGuide);
    const bare = exportOrgSettings(parseOrgSettings({ ...v2, articleGuide: { articles: [row('TEST-ARTICLE')] } }).settings).articleGuide;
    assert.deepEqual(Object.keys(bare), ['articles'], 'no empty title, source or companies');
  });

  it('needs format 2', () => {
    assert.deepEqual(paths(parseOrgSettings({ ...minimal, version: 1, articleGuide: guide() })), ['org.err.articleGuideVersion version']);
    assert.deepEqual(paths(parseOrgSettings({ ...minimal, articleGuide: guide() })), ['org.err.articleGuideVersion version']);
  });

  it('refuses the file for any problem, saying where', () => {
    const bad = (g) => paths(parseOrgSettings({ ...v2, articleGuide: g }));
    assert.deepEqual(bad([]), ['org.err.articleGuide articleGuide']);
    assert.deepEqual(bad('x'), ['org.err.articleGuide articleGuide']);
    assert.deepEqual(bad(guide({ articles: [] })), ['org.err.articleGuideArticles articleGuide.articles']);
    assert.deepEqual(bad(guide({ articles: undefined })), ['org.err.articleGuideArticles articleGuide.articles']);
    assert.deepEqual(bad(guide({ articles: Array.from({ length: 2001 }, (_, i) => row(`A${i}`)) })), ['org.err.articleGuideArticles articleGuide.articles']);
    assert.equal(parseOrgSettings({ ...v2, articleGuide: guide({ articles: Array.from({ length: 2000 }, (_, i) => row(`A${i}`)) }) }).settings.articleGuide.articles.length, 2000);
    assert.deepEqual(bad(guide({ title: 'x'.repeat(81) })), ['org.err.articleGuideText articleGuide.title']);
    assert.deepEqual(bad(guide({ source: 'x'.repeat(121) })), ['org.err.articleGuideText articleGuide.source']);
    assert.deepEqual(bad(guide({ companies: '999001' })), ['org.err.articleGuideCompanies articleGuide.companies']);
    assert.deepEqual(bad(guide({ companies: ['999 001'] })), ['org.err.articleGuideCompanies articleGuide.companies']);
    assert.deepEqual(bad(guide({ companies: Array.from({ length: 201 }, (_, i) => `C${i}`) })), ['org.err.articleGuideCompanies articleGuide.companies']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE'), 'x'] })), ['org.err.articleGuideRow articleGuide.articles[1]']);
    assert.deepEqual(bad(guide({ articles: [row('')] })), ['org.err.articleGuideArticle articleGuide.articles[0].article']);
    assert.deepEqual(bad(guide({ articles: [row('BAD;CODE')] })), ['org.err.articleGuideArticle articleGuide.articles[0].article']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE'), row(' test-article ')] })), ['org.err.articleGuideDuplicate articleGuide.articles[1].article']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE', { heading: '' })] })), ['org.err.articleGuideHeading articleGuide.articles[0].heading']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE', { heading: 'x'.repeat(121) })] })), ['org.err.articleGuideHeading articleGuide.articles[0].heading']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE', { category: 'TEST CAT' })] })), ['org.err.articleGuideCategory articleGuide.articles[0].category']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE', { category: 'x'.repeat(21) })] })), ['org.err.articleGuideCategory articleGuide.articles[0].category']);
    assert.deepEqual(bad(guide({ articles: [row('TEST-ARTICLE', { description: 'x'.repeat(501) })] })), ['org.err.articleGuideDescription articleGuide.articles[0].description']);
    assert.equal(bad(guide({ articles: Array.from({ length: 50 }, () => row('')) })).length, 10, 'a few problems said, not every row');
  });
});

describe('the owner contact and what a file says of the next ones (1.96)', () => {
  const paths = (r) => (r.problems || []).map((p) => `${p.key} ${p.path}`);
  const KEY = `POB1${'A'.repeat(160)}`;
  it('reads an address or an https page, and keeps the contact in what is exported', () => {
    for (const contact of ['owner@example.com', 'https://chat.example.test/po-boost']) {
      const { settings } = parseOrgSettings({ ...minimal, contact });
      assert.equal(settings.contact, contact);
      assert.equal(exportOrgSettings(settings).contact, contact);
    }
    for (const contact of ['Someone', 'http://chat.example.test', 'javascript:alert(1)', 'https://u:p@example.com', ['a@example.com']]) {
      assert.deepEqual(paths(parseOrgSettings({ ...minimal, contact })), ['org.err.contact contact']);
    }
  });

  it('gives the new link and the next key beside the settings, never in them', () => {
    const read = parseOrgSettings({ ...minimal, updates: { link: 'https://new.example.test/s.json', nextKey: KEY } });
    assert.deepEqual(read.updates, { link: 'https://new.example.test/s.json', nextKey: KEY });
    assert.ok(!JSON.stringify([read.settings, exportOrgSettings(read.settings)]).includes('POB1'));
    assert.deepEqual(paths(parseOrgSettings({ ...minimal, updates: 'x' })), ['org.err.updates updates']);
    assert.deepEqual(paths(parseOrgSettings({ ...minimal, updates: { link: 'https://vdoc.example.test/vdoc/easysite/x', nextKey: 'POB1' } })), ['org.err.updatesLink updates.link', 'org.err.updatesKey updates.nextKey']);
  });
});

describe('attributes of purchase orders (1.97)', () => {
  const v2 = { version: 2, ...minimal };
  const paths = (r) => (r.problems || []).map((p) => `${p.key} ${p.path}`);
  const team = (extra = {}) => ({ key: 'team', name: 'Team', kind: 'list', values: ['Team Alpha', 'Team Beta'], ...extra });

  it('is none unless said; exported as given and read again the same', () => {
    assert.equal(parseOrgSettings(v2).settings.attributes, undefined);
    const { settings, problems } = parseOrgSettings({ ...v2, attributes: DEMO_ATTRIBUTES });
    assert.equal(problems, undefined);
    assert.equal(settings.attributes.list.length, DEMO_ATTRIBUTES.list.length);
    const out = exportOrgSettings(settings);
    assert.equal(out.version, 2);
    assert.deepEqual(parseOrgSettings(formatOrgSettings(out)).settings.attributes, settings.attributes);
  });

  it('needs format 2, and refuses the file for any problem, saying where', () => {
    assert.deepEqual(paths(parseOrgSettings({ ...minimal, attributes: { list: [team()] } })), ['org.err.attributesVersion version']);
    const bad = (...list) => paths(parseOrgSettings({ ...v2, attributes: { list } }));
    assert.deepEqual(paths(parseOrgSettings({ ...v2, attributes: [] })), ['org.err.attributes attributes']);
    assert.deepEqual(bad(), ['org.err.attributesList attributes.list']);
    for (const key of ['Team', 'x-team', 'budget', '']) assert.deepEqual(bad(team({ key })), ['org.err.attributeKey attributes.list[0].key'], key);
    assert.deepEqual(bad(team(), team({ name: 'Other' })), ['org.err.attributeTwice attributes.list[1].key']);
    assert.deepEqual(bad(team(), team({ key: 'other' })), ['org.err.attributeTwice attributes.list[1].name']);
    assert.deepEqual(bad(team({ kind: 'colour', values: undefined })), ['org.err.attributeKind attributes.list[0].kind']);
    assert.deepEqual(bad(team({ values: [] })), ['org.err.attributeValues attributes.list[0].values'], 'nothing could be chosen');
    assert.deepEqual(bad(team({ values: ['A; B'] })), ['org.err.attributeValue attributes.list[0].values[0]'], '; separates values');
    assert.deepEqual(bad(team({ values: ['Alpha', 'alpha'] })), ['org.err.attributeTwice attributes.list[0].values[1]']);
  });
});
