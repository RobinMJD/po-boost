import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  consultationLinkOf, storedConsultation, amountOf, parseLedgerRows, parseCategoryRows, parseChartRows, parseConsultationPage, sqlRowsOf, readConsultation, docTypeOf,
  parseConsultationIndex, readConsultations, consultationIndexPath,
} from '../../../extension/lib/vdoc/ledger.js';
import {
  summarizeLedger, ledgerForStore, storedLedger, defaultYear, lineRefOf, lineCodes, budgetSharesOf, withPoLines, poLinesOf, poLinesToRead, budgetView,
  exportRows, exportColumns, parseCsv, tableOf, guessMapping, budgetFromTable, budgetFileOf, storedBudgetFile, readBudgetFile, budgetFileForBackup,
  readBudgetFileBackup, planBudgetFile,
} from '../../../extension/lib/budget-ledger.js';
import { buildXlsx } from '../../../extension/lib/xlsx.js';
import { planImport, applyImport, buildBackup, toJsonText } from '../../../extension/lib/backup.js';
import { parseOrgSettings, exportOrgSettings } from '../../../extension/lib/org-config.js';
import { parseOrgAddition, mergeOrgRaw } from '../../../extension/lib/org-merge.js';
import { createTransport } from '../../../extension/lib/talentia/http.js';

const ORIGIN = 'https://vdoc.example.org';
const APP_DOC = '/vdoc/easysite/workplace/applications/budget-follow-up-0/BudgetProcess/edit-document/880001';

// A ledger row as VDoc's "Tableau Budget" answers it (observed shape; every value made up).
const row = (po, type, amount, extra = {}) => ({
  Entity: '999001', 'Fiscal year': '2026', 'Cost Center/Project': 'CC100 - Digital/P000 - Default', 'Budget category': ' 7) Fees', Supplier: 'NORTHWIND IT',
  'Document type': type, 'Document number': `D${Math.random().toString(36).slice(2, 8)}`, 'PO number': po, 'Accounting date': '2026-06-30', Description: 'Invoice June', 'Committed/Actual': amount,
  ...extra,
});
// The three POs whose year amounts were checked by hand against VDoc (their amounts as observed; numbers and names made up):
// 71,340 (paid, invoiced not paid, still committed; accruals netting out), 61,625 and 67,450 (a 2025 row left out).
const VERIFIED = [
  row('40346', 'Facture réglée', 17835), row('40346', 'Facture réglée', '17 835,00'), row('40346', 'Facture', 17835), row('40346', 'Commande', '17835.00', { 'Accounting date': '2026-12-31' }),
  row('40346', 'PROVISION', 17835, { 'Accounting date': '2026-05-31' }), row('40346', 'PROVISION', -17835, { 'Accounting date': '2026-06-01' }),
  row('40520', 'Facture réglée', 24012.5), row('40520', 'Facture réglée', '24 012,50'), row('40520', 'Commande', 13600, { 'Accounting date': '2026-11-30' }),
  row('40520', 'PROVISION', '-5 000,00'), row('40520', 'PROVISION', '5000'),
  row('40511', 'Facture réglée', 16862.5), row('40511', 'Facture réglée', 16862.5), row('40511', 'Facture réglée', 16862.5), row('40511', 'Commande', 16862.5),
  row('40511', 'Commande', 5000, { 'Fiscal year': '2025', 'Accounting date': '2025-12-31' }),
  // Rows without a PO: an expense report names an employee, payroll too.
  row('', 'NDF', 312.4, { Supplier: 'DOE John', Description: 'Train Paris-Lyon DOE John' }),
  row('', 'PAIE', 4100, { Supplier: 'ROE Jane', Description: 'Salary ROE Jane' }),
  row('', 'OD', -150, { Supplier: '-' }),
];

describe('budgets from VDoc: the consultation\'s link', () => {
  it('is a process document on VDoc\'s address: VDoc\'s own link, or where it leads; never another site, a PO, or a path that is not one', () => {
    assert.deepEqual(consultationLinkOf(`${ORIGIN}/vdoc/easysite/workplace/plugin:sys.process/edit-document/880001?activity=12`, ORIGIN).link,
      { path: '/vdoc/easysite/workplace/plugin:sys.process/edit-document/880001', docId: '880001', app: '', process: '' });
    assert.deepEqual(consultationLinkOf(` ${ORIGIN}${APP_DOC}#x `, ORIGIN).link, { path: APP_DOC, docId: '880001', app: 'budget-follow-up-0', process: 'BudgetProcess' });
    assert.equal(consultationLinkOf(`https://elsewhere.example.org${APP_DOC}`, ORIGIN).problem, 'origin');
    assert.equal(consultationLinkOf(`https://user:pw@vdoc.example.org${APP_DOC}`, ORIGIN).problem, 'url');
    assert.equal(consultationLinkOf('not a link', ORIGIN).problem, 'url');
    assert.equal(consultationLinkOf(`${ORIGIN}/vdoc/easysite/workplace/applications/budget-follow-up-0/index`, ORIGIN).problem, 'path');
    assert.equal(consultationLinkOf(`${ORIGIN}/vdoc/easysite/workplace/applications/../x/edit-document/1`, ORIGIN).problem, 'path');
    assert.equal(consultationLinkOf(`${ORIGIN}/vdoc/easysite/workplace/applications/a%2F..%2Fb/P/edit-document/1`, ORIGIN).problem, 'path');
    assert.equal(consultationLinkOf(`${ORIGIN}/vdoc/easysite/workplace/applications/purchase-orders-1/PurchaseProcess/edit-document/5`, ORIGIN, { ordersApp: 'purchase-orders-1' }).problem, 'orders');
    assert.equal(consultationLinkOf(`${ORIGIN}${APP_DOC}`, '').problem, 'origin');
    assert.equal(storedConsultation({ path: APP_DOC, title: 'Mine', at: 5 }, ORIGIN).title, 'Mine');
    assert.equal(storedConsultation({ path: APP_DOC }, 'https://other.example.org').docId, '880001', 'kept as a path: checked again for the address in use');
    assert.equal(storedConsultation({ path: '/vdoc/other' }, ORIGIN), null);
  });
});

describe('budgets from VDoc: the user\'s consultations (1.87)', () => {
  const PLUGIN = '/vdoc/easysite/workplace/plugin:sys.process/edit-document/';
  // The budget application's index as observed (a table view, one row per consultation; every value made up).
  const rowOf = (href, title, creator, date) => `<tr id="" class=""><td nowrap="true" class="cell1 "><input type="checkbox" class="checkbox" /><a href="javascript:void(0);"><span>Supprimer</span></a></td>
<td class="cell1 has-title " data-vdp-th="Intitulé de la consultation"><a href="${href}" target="_self" class="postaction">${title}</a></td>
<td class="cell1 has-title " data-vdp-th="Créateur">${creator}</td><td class="cell1 has-title " data-vdp-th="Date de création">${date}</td></tr>`;
  const indexOf = (rows, { user = 'John DOE', pager = true, total = rows.length } = {}) => `<html><body><strong class="username">${user}</strong>
<div class="screen vui-screen-view"><div class="pager">${pager ? `<div class="items">Éléments 1 - ${rows.length} / ${total}</div>` : ''}</div>
<div class="table-view responsive-table"><table class="table"><tr><th></th><th>Intitulé de la consultation</th><th>Créateur</th><th>Date de création</th></tr>
${rows.join('\n')}</table></div></div></body></html>`;

  it('lists the user\'s own consultations, newest first, each once; never another site\'s, a PO\'s, or the creator', () => {
    const got = parseConsultationIndex(indexOf([
      rowOf(`${PLUGIN}880001`, 'Budget CC-TEST &amp; co', 'John DOE', '03/11/2026'),
      rowOf(`${PLUGIN}880002`, 'Old budget', 'john  doe', '15/01/2025'),
      rowOf(`${PLUGIN}880003`, 'Not mine', 'Jane ROE', '01/12/2026'),
      rowOf(`${PLUGIN}880001`, 'Again', 'John DOE', '01/12/2026'),
      rowOf(`https://elsewhere.example.org${PLUGIN}880004`, 'Elsewhere', 'John DOE', '01/12/2026'),
      rowOf(`${ORIGIN}/vdoc/easysite/workplace/applications/budget-follow-up-0/BudgetProcess/edit-document/880005`, 'Absolute', 'John DOE', '2026-12-10'),
      rowOf('/vdoc/easysite/workplace/applications/purchase-orders-1/PurchaseProcess/edit-document/5', 'A PO', 'John DOE', '01/12/2026'),
      rowOf('/vdoc/easysite/workplace/applications/a/../b/edit-document/6', 'Odd', 'John DOE', '01/12/2026'),
    ], { total: 8 }), { origin: ORIGIN, ordersApp: 'purchase-orders-1' });
    assert.equal(got.readable, true);
    assert.deepEqual(got.items, [
      { path: '/vdoc/easysite/workplace/applications/budget-follow-up-0/BudgetProcess/edit-document/880005', docId: '880005', title: 'Absolute', date: '2026-12-10' },
      { path: `${PLUGIN}880001`, docId: '880001', title: 'Budget CC-TEST & co', date: '2026-11-03' },
      { path: `${PLUGIN}880002`, docId: '880002', title: 'Old budget', date: '2025-01-15' },
    ]);
    assert.equal(got.shown, 3);
    assert.equal(got.total, 7, 'as the pager counts, less the other user\'s');
    assert.ok(!JSON.stringify(got).includes('DOE'), 'the creator is never kept');
  });

  it('keeps every row when the user is not named among the creators; says an empty list, and a page that is not the list', () => {
    const rows = [rowOf(`${PLUGIN}880001`, 'A', 'Jane ROE', '03/11/2026'), rowOf(`${PLUGIN}880002`, 'B', 'Jim POE', '02/11/2026')];
    assert.equal(parseConsultationIndex(indexOf(rows, { user: 'Someone' })).shown, 2);
    assert.equal(parseConsultationIndex(indexOf(rows, { user: '' })).shown, 2);
    const more = parseConsultationIndex(indexOf(rows.slice(0, 1), { user: 'Someone', total: 60 }));
    assert.deepEqual([more.shown, more.total], [1, 60], 'one page of 60: said');
    const empty = parseConsultationIndex(indexOf([]));
    assert.deepEqual([empty.readable, empty.shown, empty.total], [true, 0, 0]);
    for (const page of ['', '<html><body><h1>Error</h1></body></html>', null, 42]) {
      const got = parseConsultationIndex(page);
      assert.deepEqual([got.readable, got.items.length], [false, 0]);
    }
  });

  it('reads the index with one GET, its redirects not followed; signed out said; a name that is not one never asked', async () => {
    const asked = [];
    const vdocOf = (answer) => {
      const changes = [];
      const fetchImpl = async (url, init) => {
        asked.push({ path: new URL(url).pathname, method: init.method || 'GET', redirect: init.redirect });
        return answer();
      };
      return { changes, vdoc: { enabled: true, origin: ORIGIN, http: createTransport({ baseUrl: ORIGIN, fetchImpl, name: 'VDoc' }), changed: (p) => changes.push(p) } };
    };
    const html = (body, status = 200, headers = {}) => new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
    const ok = vdocOf(() => html(indexOf([rowOf(`${PLUGIN}880001`, 'Mine', 'John DOE', '03/11/2026')])));
    const got = await readConsultations(ok.vdoc, 'budget-follow-up-0');
    assert.equal(got.status, 'ok');
    assert.deepEqual(got.items.map((i) => i.docId), ['880001']);
    assert.deepEqual(asked, [{ path: '/vdoc/easysite/workplace/applications/budget-follow-up-0/index', method: 'GET', redirect: 'manual' }]);
    const signIn = vdocOf(() => html('<html><script>location.replace("/vdoc/navigation/openid-connect-auth?url=x")</script></html>'));
    assert.equal((await readConsultations(signIn.vdoc, 'budget-follow-up-0')).status, 'signed_out');
    assert.equal(signIn.changes[0].status, 'signed_out');
    const moved = vdocOf(() => new Response(null, { status: 302, headers: { location: '/vdoc/navigation/login' } }));
    assert.equal((await readConsultations(moved.vdoc, 'budget-follow-up-0')).status, 'signed_out');
    const missing = vdocOf(() => html('no', 404));
    assert.equal((await readConsultations(missing.vdoc, 'budget-follow-up-0')).status, 'unavailable');
    asked.length = 0;
    for (const app of ['', '..', 'a/b', 'x?y', 'purchase-orders-1']) {
      assert.deepEqual(await readConsultations(ok.vdoc, app, { ordersApp: 'purchase-orders-1' }), { status: 'unavailable', reason: 'app' });
    }
    assert.equal(asked.length, 0);
    assert.equal(consultationIndexPath('../x'), '');
    assert.equal((await readConsultations({ enabled: false }, 'budget-follow-up-0')).status, 'disabled');
  });
});

describe('budgets from VDoc: reading the tables', () => {
  it('reads numbers as VDoc may write them', () => {
    assert.deepEqual(['2 718 090,00', '2,718,090.00', '-17835.5', '1 234 €', '(12,5)', '', '-', 'abc', 42, '1.234.567'].map(amountOf),
      [2718090, 2718090, -17835.5, 1234, -12.5, null, null, null, 42, 1234567]);
  });

  it('keeps each ledger row\'s type, sign, year and trimmed category; drops descriptions, and the names of expense reports and payroll', () => {
    const rows = parseLedgerRows(VERIFIED);
    assert.equal(rows.length, VERIFIED.length);
    assert.deepEqual(rows[1], {
      entity: '999001', year: '2026', costCenter: 'CC100 - Digital/P000 - Default', category: '7) Fees', type: 'paid', typeLabel: 'Facture réglée', supplier: 'NORTHWIND IT',
      po: '40346', date: '2026-06-30', amount: 17835,
    });
    assert.equal(rows[5].amount, -17835);
    assert.equal(rows[15].year, '2025');
    const personal = rows.filter((r) => r.type === 'expense' || r.type === 'payroll');
    assert.deepEqual(personal.map((r) => [r.type, r.supplier, r.po]), [['expense', '', ''], ['payroll', '', '']]);
    assert.ok(!JSON.stringify(rows).match(/DOE|ROE|Train|Salary|Invoice June/), 'no name, no description');
    assert.equal(rows[18].supplier, '', 'VDoc\'s "-" is no supplier');
    assert.deepEqual(['Commande', 'Facture', 'Facture réglée', 'PROVISION', 'CCA', 'OD', 'NDF', 'PAIE', 'Autre'].map(docTypeOf),
      ['order', 'invoice', 'paid', 'accrual', 'prepaid', 'adjustment', 'expense', 'payroll', 'other']);
    // Missing fields, a year from the date, a French date, an amount as text, no amount: left out.
    assert.deepEqual(parseLedgerRows([{ 'Committed/Actual': '10,5', 'Accounting date': '31/12/2025', 'PO number': 'n/a' }, { Entity: 'X' }, null]),
      [{ entity: '', year: '2025', costCenter: '', category: '', type: 'other', typeLabel: '', supplier: '', po: '', date: '2025-12-31', amount: 10.5 }]);
  });

  it('reads VDoc\'s answer, its budget by category and its chart', () => {
    assert.equal(sqlRowsOf('{"rows":[{"a":1}],"definition":{"numberOfRows":1,"user":{"language":"fr"}}}').length, 1);
    assert.equal(sqlRowsOf('<html>sign in</html>'), null);
    assert.equal(sqlRowsOf({ definition: {} }), null);
    assert.deepEqual(parseCategoryRows([{ 'Fiscal year': '2026', 'Budget category': ' 9) Upkeep and maintenance', Budget: 2718090, 'Committed/Actual': '2386277,93', 'To be committed': 331812.07 }]),
      [{ year: '2026', category: '9) Upkeep and maintenance', budget: 2718090, committed: 2386277.93, toCommit: 331812.07 }]);
    assert.deepEqual(parseChartRows([
      { xAxis: 'CC100 - Digital / P000 - Default', yAxis: 1000, zAxis: 1, zAxisName: 'To be committed' },
      { xAxis: 'CC100 - Digital / P000 - Default', yAxis: '2 000', zAxis: 2, zAxisName: 'Committed/Actual' },
    ]).map((r) => [r.kind, r.amount]), [['toCommit', 1000], ['committed', 2000]]);
  });

  it('finds the page\'s title and the tables\' scope, written or encoded', () => {
    const page = '<html><title>VDoc</title><h1>My budget &amp; me</h1><strong class="username">John DOE</strong>'
      + '<script>load("/vdoc/navigation/sql?scopeURI=uril%3A%2F%2Fvdoc%2FworkflowContainer%2FDefaultOrganization%2FWFDemo%2FBudgetDemo%3A0%2FBudget&commandId=x")</script></html>';
    assert.deepEqual(parseConsultationPage(page), { title: 'My budget & me', user: 'John DOE', scope: 'uril://vdoc/workflowContainer/DefaultOrganization/WFDemo/BudgetDemo:0/Budget' });
    assert.equal(parseConsultationPage('<h1>x</h1>').scope, '');
  });

  // VDoc as a fetch: its sign-in page when signed out, its own link a redirect to the document, the tables as JSON.
  const fakeVdoc = ({ signedOut = false, scopeInPage = true, counted = 0 } = {}) => {
    const asked = [];
    const fetchImpl = async (url, init) => {
      const u = new URL(url);
      asked.push(`${u.pathname}${u.search}`);
      const res = (status, body, headers = {}) => new Response(body, { status, headers });
      if (signedOut) return res(200, '<html><script>location.replace("/vdoc/navigation/openid-connect-auth?url=x")</script></html>', { 'content-type': 'text/html' });
      const doc = () => res(200, `<h1>Budget CC100</h1><strong class="username">John DOE</strong>${scopeInPage ? '<a data-scope="uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget">' : ''}`, { 'content-type': 'text/html' });
      // VDoc's own link: a 302 to the document in its application, followed as a browser follows it (where it landed: its url).
      if (u.pathname.includes('plugin:sys.process')) {
        assert.equal(init.redirect, 'follow');
        return Object.defineProperty(doc(), 'url', { value: `${ORIGIN}${APP_DOC}` });
      }
      if (u.pathname === APP_DOC) {
        assert.equal(init.redirect, 'manual', 'the document itself: no redirect followed');
        return doc();
      }
      if (u.pathname === '/vdoc/navigation/sql') {
        assert.equal(init.headers['X-Requested-With'], 'XMLHttpRequest');
        const id = u.searchParams.get('commandId');
        const rows = id === 'Tableau Budget' ? VERIFIED : id === 'Cumul par rubrique' ? [{ 'Fiscal year': '2026', 'Budget category': ' 7) Fees', Budget: 200000, 'Committed/Actual': 150000, 'To be committed': 50000 }]
          : [{ xAxis: 'CC100', yAxis: 50000, zAxis: 1, zAxisName: 'To be committed' }];
        return res(200, JSON.stringify({ rows, definition: { numberOfRows: id === 'Tableau Budget' && counted ? counted : rows.length } }), { 'content-type': 'text/json' });
      }
      return res(404, 'no');
    };
    const changes = [];
    return {
      asked, changes,
      vdoc: { enabled: true, origin: ORIGIN, http: createTransport({ baseUrl: ORIGIN, fetchImpl, name: 'VDoc' }), changed: (p) => changes.push(p) },
    };
  };

  it('opens the consultation (VDoc\'s link followed to its document only), then reads its three tables with GET only', async () => {
    const { vdoc, asked } = fakeVdoc();
    const link = consultationLinkOf(`${ORIGIN}/vdoc/easysite/workplace/plugin:sys.process/edit-document/880001`, ORIGIN).link;
    const steps = [];
    const got = await readConsultation(vdoc, link, { onStep: (s) => steps.push(s) });
    assert.equal(got.status, 'ok');
    assert.equal(got.path, APP_DOC);
    assert.equal(got.page.title, 'Budget CC100');
    assert.equal(got.ledger.length, VERIFIED.length);
    assert.deepEqual(steps, ['page', 'chart', 'categories', 'ledger']);
    assert.equal(asked.length, 4);
    assert.deepEqual(asked.slice(1).map((a) => new URL(a, ORIGIN).searchParams.get('commandId')), ['Select BAR CHART', 'Cumul par rubrique', 'Tableau Budget']);
    assert.ok(asked.slice(1).every((a) => new URL(a, ORIGIN).searchParams.get('scopeURI') === 'uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget'));
    // Where it was is read directly next time.
    assert.equal((await readConsultation(vdoc, consultationLinkOf(`${ORIGIN}${got.path}`, ORIGIN).link)).status, 'ok');
    // VDoc's link landing on another document: as signed out.
    const other = await readConsultation(vdoc, { path: '/vdoc/easysite/workplace/plugin:sys.process/edit-document/5', docId: '5' });
    assert.equal(other.status, 'signed_out');
    assert.equal(got.partial, null, 'all read');
  });

  it('says when VDoc counted more ledger rows than it gave: read in part, kept and said (1.80.1)', async () => {
    const { vdoc } = fakeVdoc({ counted: 250000 });
    const got = await readConsultation(vdoc, { path: APP_DOC, docId: '880001' });
    assert.deepEqual(got.partial, { read: VERIFIED.length, total: 250000 });
    const back = storedLedger(JSON.parse(JSON.stringify(ledgerForStore(got))));
    assert.deepEqual(back.partial, { read: VERIFIED.length, total: 250000 });
    assert.equal(storedLedger(JSON.parse(JSON.stringify(ledgerForStore({ ledger: [] })))).partial, null);
  });

  it('says signed out (and tells VDoc\'s state), and says when no scope is known; the organization\'s scope and names win', async () => {
    const out = fakeVdoc({ signedOut: true });
    const got = await readConsultation(out.vdoc, { path: APP_DOC, docId: '880001' });
    assert.equal(got.status, 'signed_out');
    assert.equal(out.changes[0].status, 'signed_out');
    const none = fakeVdoc({ scopeInPage: false });
    assert.equal((await readConsultation(none.vdoc, { path: APP_DOC, docId: '880001' })).reason, 'scope');
    const set = fakeVdoc({ scopeInPage: false });
    const ok = await readConsultation(set.vdoc, { path: APP_DOC, docId: '880001' }, { scope: 'uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget' });
    assert.equal(ok.status, 'ok');
    assert.equal((await readConsultation({ enabled: false }, { path: APP_DOC, docId: '1' })).status, 'disabled');
  });
});

describe('budgets from VDoc: a PO\'s year amount', () => {
  const years = summarizeLedger(parseLedgerRows(VERIFIED));
  const po = (n) => years['2026'].pos.find((p) => p.po === n);

  it('is the sum of all its rows of the fiscal year: paid, invoiced, still committed, accruals netting out', () => {
    assert.deepEqual(['40346', '40520', '40511'].map((n) => po(n).amount), [71340, 61625, 67450]);
    assert.deepEqual(
      ['paid', 'invoiced', 'accrued', 'committed', 'other'].map((f) => po('40346')[f]), [35670, 17835, 0, 17835, 0], 'its breakdown');
    assert.deepEqual([po('40346').from, po('40346').to], ['2026-05-31', '2026-12-31']);
    assert.equal(po('40346').category, '7) Fees');
    assert.deepEqual(po('40511').years, ['2025', '2026'], 'a PO of two fiscal years');
    assert.equal(years['2025'].pos[0].amount, 5000, 'its 2025 row counts in 2025');
  });

  it('keeps rows without a PO as totals by type only', () => {
    assert.deepEqual(years['2026'].nonPo, { expense: 312.4, payroll: 4100, adjustment: -150 });
    const kept = ledgerForStore({ ledger: parseLedgerRows(VERIFIED), page: { title: 'Budget CC100' }, rows: VERIFIED.length }, 1000);
    assert.ok(!JSON.stringify(kept).match(/DOE|ROE/));
    const back = storedLedger(JSON.parse(JSON.stringify(kept)));
    assert.equal(back.years['2026'].pos.find((p) => p.po === '40346').amount, 71340);
    assert.equal(defaultYear(back, 2026), '2026');
    assert.equal(defaultYear(back, 2027), '2026', 'the latest when the current one is not there');
    assert.equal(storedLedger({ v: 2 }), null);
    assert.equal(back.years['2026'].cut, null, 'nothing left out');
  });

  it('keeps 20,000 POs a year at least, and counts and sums the smallest left out beyond (1.80.1)', () => {
    const many = [];
    for (let i = 0; i < 20003; i += 1) many.push({ year: '2026', entity: '999001', po: String(100000 + i), type: 'invoice', amount: 20003 - i, date: '2026-06-30' });
    const kept = storedLedger(JSON.parse(JSON.stringify(ledgerForStore({ ledger: many }))));
    assert.equal(kept.years['2026'].pos.length, 20000);
    assert.deepEqual(kept.years['2026'].cut, { pos: 3, amount: 6 }, 'the three smallest: 3 + 2 + 1');
    assert.equal(kept.years['2026'].pos.at(-1).amount, 4);
  });
});

describe('budgets from VDoc: budget lines', () => {
  const ref = lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true } } });

  it('recognises a budget line ID in the external reference, else in the labels when the organization says so', () => {
    assert.deepEqual(lineCodes({ reference: 'BL-00006', label: 'x' }, '', ref), ['BL-00006']);
    assert.deepEqual(lineCodes({ reference: 'see BL-00007 Q4', label: 'x' }, '', ref), ['BL-00007']);
    assert.deepEqual(lineCodes({ reference: 'Consulting', label: 'Analyst BL-00002 days' }, '', ref), ['BL-00002']);
    assert.deepEqual(lineCodes({ reference: '', label: 'Analyst' }, 'PO for BL-00011', ref), ['BL-00011']);
    assert.deepEqual(lineCodes({ reference: 'Consulting', label: 'Analyst BL-00002' }, '', lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$' } } })), [], 'labels not searched');
    // Without a pattern: the reference as it is.
    assert.deepEqual(lineCodes({ reference: 'ANY-REF', label: '' }, '', lineRefOf(null)), ['ANY-REF']);
    // Without a pattern, labels are never searched: no code shape is assumed (1.80.1).
    assert.deepEqual(lineCodes({ reference: '', label: 'ABC-GR-00094 run' }, '', lineRefOf({ budgets: { lineRef: { searchLabels: true } } })), []);
    assert.equal(lineRefOf({ budgets: { lineRef: { pattern: '(' } } }).pattern, null, 'a pattern that is not one: none');
  });

  it('takes the ID out of a reference that holds more than it, unless the pattern matches the reference whole (1.90.1)', () => {
    const lookaround = '(?<![A-Za-z0-9])[A-Z]{2,4}[-_](GR|HQ)[-_]\\d{5}(?!\\d)';
    const words = '\\b[A-Z]{2,4}[-_](GR|HQ)[-_]\\d{5}\\b';
    const { settings } = parseOrgSettings({ format: 'po-boost-organization', version: 2, talentia: { url: 'https://finance.example.test', signInName: 'acme' }, budgets: { lineRef: { pattern: lookaround } } });
    const around = lineRefOf(settings);
    assert.equal(around.source, lookaround, 'a lookbehind pattern accepted by the organization settings');
    const codes = (reference, r = around, label = '') => lineCodes({ reference, label }, '', r);
    assert.deepEqual(codes('XX-GR-99901 Some text'), ['XX-GR-99901']);
    assert.deepEqual(codes('XX_GR_99901_Some text'), ['XX_GR_99901']);
    assert.deepEqual(codes('TEST_HQ_99902'), ['TEST_HQ_99902'], 'the whole reference: as it is');
    assert.deepEqual(codes('XX-GR-99901 / TEST_HQ_99902'), ['XX-GR-99901', 'TEST_HQ_99902']);
    assert.deepEqual(codes('XX-GR-999011'), [], 'never part of a longer number');
    assert.deepEqual(codes('XX-GR-999011 Some text'), []);
    const w = lineRefOf({ budgets: { lineRef: { pattern: words } } });
    assert.deepEqual(codes('XX-GR-99901 Some text', w), ['XX-GR-99901']);
    assert.deepEqual(codes('Re: TEST-HQ-99902, Q4', w), ['TEST-HQ-99902']);
    assert.deepEqual(codes('XX-GR-999011', w), []);
    const anchored = lineRefOf({ budgets: { lineRef: { pattern: '^XX-GR-\\d{5}$' } } });
    assert.deepEqual(codes('XX-GR-99901', anchored), ['XX-GR-99901']);
    assert.deepEqual(codes('XX-GR-99901_Some text', anchored), ['XX-GR-99901']);
    assert.deepEqual(codes('XX-GR-999011', anchored), []);
    // A budget file's ID column: cells the pattern matches whole, not a label naming one.
    const table = tableOf(parseCsv('Note,Key,Value\nXX-GR-99901 Some text,XX-GR-99901,100\nTEST_HQ_99902 Other,TEST_HQ_99902,200'));
    assert.deepEqual(guessMapping(table, around), { line: 1, amount: 2, label: 0 });
  });

  it('shares a PO between its budget lines in proportion to its lines\' amounts, marked split', () => {
    const got = budgetSharesOf([
      { reference: 'BL-00006', amount: 6000, received: 1000 }, { reference: 'BL-00002', amount: 3000, received: 3000 }, { reference: '', label: 'Travel', amount: 1000 },
    ], '', ref);
    assert.equal(got.split, true);
    assert.deepEqual(got.shares.map((s) => [s.id, Math.round(s.share * 100), s.ordered, s.received]), [['BL-00006', 60, 6000, 1000], ['BL-00002', 30, 3000, 3000], ['', 10, 1000, 0]]);
    assert.equal(budgetSharesOf([{ reference: 'BL-00006', amount: 10 }], '', ref).split, false);
    assert.equal(budgetSharesOf([], '', ref), null);
  });

  // The ledger of a year: a split PO, a PO on no budget line, a duplicate pair, a PO under two companies, a PO not listed.
  const rows = [
    ...VERIFIED,
    row('40600', 'Facture réglée', 10000, { Supplier: 'CONTOSO' }), row('40601', 'Commande', 9800, { Supplier: 'CONTOSO' }),
    row('40700', 'Facture', 5000, { Entity: '999002' }), row('40700', 'Facture', 5000),
  ];
  const ledger = storedLedger(JSON.parse(JSON.stringify(ledgerForStore({ ledger: parseLedgerRows(rows) }))));
  const lines = (...l) => ({ at: 1, lines: l.map(([reference, amount, received = 0]) => ({ reference, label: '', amount, received })) });
  const poLines = {
    '999001|40346': lines(['BL-00019', 71340, 53505]),
    '999001|40520': lines(['BL-00002', 50000, 48025], ['BL-00006', 25000, 0]),
    '999001|40511': lines(['Consulting', 67450]),
    '999001|40600': lines(['BL-00011', 10000, 10000]),
    '999001|40601': lines(['BL-00011', 10200]),
    '999001|40700': { at: 1, lines: [], missing: 'notListed' },
  };
  const info = { '999001|40600': { description: 'Firewall audit', supplierName: 'CONTOSO', amount: 10000, received: 10000, date: '2026-03-01', realizationDate: '2026-06-30' },
    '999001|40601': { description: 'Firewall audit (2)', supplierName: 'CONTOSO', amount: 10200, received: 0, date: '2026-05-01', realizationDate: '2026-09-30' } };
  const budget = budgetFileOf({ name: 'budget.csv', year: '2026', lines: [{ id: 'BL-00019', label: 'Upkeep SIEM', amount: 95000 }, { id: 'BL-00011', label: 'Licences', amount: 15000 }, { id: 'BL-00030', amount: 1000 }] });
  const view = budgetView({ ledger, year: '2026', poLines, poInfo: (k) => info[k] || null, ref, budget });

  it('groups POs by budget line, with the budget, what is left and the checks', () => {
    const byId = Object.fromEntries(view.lines.map((l) => [l.id, l]));
    assert.equal(byId['BL-00019'].amount, 71340);
    assert.equal(byId['BL-00019'].left, 23660);
    assert.equal(byId['BL-00019'].label, 'Upkeep SIEM');
    assert.equal(byId['BL-00002'].amount, 41083.33, '2/3 of 61,625');
    assert.equal(byId['BL-00006'].amount, 20541.67, 'its other third');
    assert.ok(byId['BL-00006'].entries[0].split);
    assert.equal(byId['BL-00011'].over, true);
    assert.equal(view.lines[view.lines.length - 1].id, '', '"No budget line" last');
    assert.deepEqual(view.checks.noLine.sort(), ['999001|40511', '999001|40700', '999002|40700']);
    assert.deepEqual(view.checks.duplicates.map((d) => d.kind).sort(), ['companies', 'similar']);
    assert.deepEqual(view.checks.duplicates.find((d) => d.kind === 'similar'), { a: '999001|40600', b: '999001|40601', kind: 'similar' });
    assert.deepEqual(view.checks.over, ['BL-00011']);
    assert.deepEqual(view.checks.noPo, ['BL-00030']);
    assert.equal(view.entries.find((e) => e.poKey === '999001|40700').note, 'notListed');
    assert.equal(view.entries.find((e) => e.poKey === '999001|40511').note, 'noRef');
    assert.equal(view.totals.budget, 111000);
    assert.equal(view.totals.nonPo, 4262.4);
    assert.equal(view.totals.left, Math.round((111000 - view.totals.amount) * 100) / 100);
    // Without the budget file of that year: no budget said.
    assert.equal(budgetView({ ledger, year: '2026', poLines, ref, budget: { ...budget, year: '2025' } }).totals.budget, null);
  });

  it('exports one row per PO and budget line, for the user\'s workbook', () => {
    const t = (k, p) => (k === 'bl.noLine' ? 'No budget line' : k === 'bl.x.splitOf' ? `Split ${p.pct}` : k);
    const out = exportRows(view, { t });
    assert.equal(exportColumns(t).length, out[0].length);
    const split = out.filter((r) => r[1] === '40520');
    assert.deepEqual(split.map((r) => [r[0], r[7], r[11], r[12], r[14]]), [['BL-00002', 41083.33, 50000, 48025, 'Split 67%'], ['BL-00006', 20541.67, 25000, 0, 'Split 33%']]);
    const firewall = out.find((r) => r[1] === '40600');
    assert.deepEqual(firewall, ['BL-00011', '40600', '999001', 'CONTOSO', 'Firewall audit', 'CC100 - Digital/P000 - Default', '7) Fees', 10000, 10000, 0, 0, 10000, 10000, '2026-03-01 – 2026-06-30', '']);
    assert.equal(out[out.length - 1][0], 'No budget line');
    assert.equal(out.reduce((n, r) => n + r[7], 0).toFixed(2), view.totals.amount.toFixed(2), 'the rows add up to the year amount');
  });

  it('keeps each PO\'s lines read (references, labels, amounts only), a failed read keeping what it had; reads again what is old or missing', () => {
    const got = new Map([['999001|1', { lines: [{ reference: 'BL-1', description: 'd', amount: 5, receivedAmount: 2, unitPrice: 9, account: '6220' }] }], ['999001|2', { lines: null, missing: 'failed' }]]);
    let kept = withPoLines(null, got, { now: 10 });
    assert.deepEqual(poLinesOf(kept)['999001|1'], { at: 10, label: '', lines: [{ reference: 'BL-1', label: 'd', amount: 5, received: 2 }], missing: null });
    kept = withPoLines(kept, new Map([['999001|1', { lines: null, missing: 'failed' }]]), { now: 20 });
    assert.equal(poLinesOf(kept)['999001|1'].lines.length, 1);
    const toRead = poLinesToRead(ledger, { pos: { '999001|40346': { at: Date.now(), lines: [{}] }, '999001|40520': { at: 0, lines: [{}] }, '999001|40700': { at: Date.now(), missing: 'notListed' } } });
    assert.ok(!toRead.keys.includes('999001|40346'));
    assert.ok(toRead.keys.includes('999001|40520') && toRead.keys.includes('999001|40700'));
  });
});

describe('budgets from VDoc: the user\'s budget file', () => {
  it('reads CSV (either separator, quotes, BOM), guesses its columns and adds up an ID given twice', async () => {
    const csv = '\ufeffLigne budgétaire;Libellé;Montant\r\nBL-00006;"Consultant A; Q4";"64 000,00"\r\nBL-00002;Analyst B;80750\r\n;Total;144750\r\nBL-00006;Extra;1000\r\n';
    const table = tableOf(parseCsv(csv));
    assert.deepEqual(table.headers, ['Ligne budgétaire', 'Libellé', 'Montant']);
    const mapping = guessMapping(table, lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$' } } }));
    assert.deepEqual(mapping, { line: 0, amount: 2, label: 1 });
    const got = budgetFromTable(table, mapping);
    assert.deepEqual(got.lines, [{ id: 'BL-00006', label: 'Consultant A; Q4', amount: 65000 }, { id: 'BL-00002', label: 'Analyst B', amount: 80750 }]);
    assert.deepEqual([got.skipped, got.merged], [1, 1]);
    assert.deepEqual(guessMapping(tableOf(parseCsv('code,amount\nX-1,5\nX-2,"1,500.50"'))), { line: 0, amount: 1, label: null });
    const bytes = new TextEncoder().encode(csv);
    assert.equal((await readBudgetFile(bytes)).rows.length, 4);
    await assert.rejects(readBudgetFile(new Uint8Array([1, 2])), { code: 'unreadable' });
  });

  it('reads an Excel workbook\'s first sheet', async () => {
    const xlsx = await buildXlsx([{ name: 'Budget', columns: [{ header: 'Budget line', type: 'text' }, { header: 'Label', type: 'text' }, { header: 'Amount', type: 'money' }],
      rows: [['BL-00006', 'Consultant A & co', 64000], ['BL-00002', 'Analyst B', 80750.5]] }]);
    const table = await readBudgetFile(xlsx);
    assert.deepEqual(table.headers, ['Budget line', 'Label', 'Amount']);
    assert.deepEqual(table.rows, [['BL-00006', 'Consultant A & co', '64000'], ['BL-00002', 'Analyst B', '80750.5']]);
    assert.deepEqual(budgetFromTable(table, guessMapping(table)).lines.map((l) => l.amount), [64000, 80750.5]);
  });

  it('is kept as its lines; in backups, added only where there is none', () => {
    const f = budgetFileOf({ name: 'b.csv', year: '2026', lines: [{ id: 'BL-1', label: 'x', amount: '10' }, { id: '', amount: 1 }], at: 3 });
    assert.deepEqual(f, { v: 1, name: 'b.csv', year: '2026', at: 3, lines: [{ id: 'BL-1', label: 'x', amount: 10 }] });
    assert.equal(budgetFileOf({ lines: [] }), null);
    assert.deepEqual(storedBudgetFile(f), f);
    const out = budgetFileForBackup(f);
    assert.deepEqual(out, { name: 'b.csv', year: '2026', lines: [{ id: 'BL-1', label: 'x', amount: 10 }] });
    const fail = (where) => { throw Object.assign(new Error('damaged'), { where }); };
    assert.equal(readBudgetFileBackup(out, { fail }).lines.length, 1);
    assert.throws(() => readBudgetFileBackup({ lines: [{ id: '' }] }, { fail }), /damaged/);
    assert.equal(readBudgetFileBackup(null, { fail }), null);
    assert.deepEqual(planBudgetFile(readBudgetFileBackup(out, { fail }), null).add.lines.length, 1);
    assert.equal(planBudgetFile(readBudgetFileBackup(out, { fail }), f).add, null);
  });
});

describe('budgets from VDoc: backups', () => {
  it('carry the budget file, never VDoc\'s or Talentia\'s data; it is added where this browser has none', () => {
    const NOW = Date.parse('2026-12-15T12:00:00');
    const file = budgetFileOf({ name: 'budget.csv', year: '2026', lines: [{ id: 'BL-00006', label: 'Consultants', amount: 64000 }], at: NOW });
    const stored = { budgetFile: file, budgetLedger: { v: 1, years: { 2026: { pos: [{ po: '1' }] } } }, budgetPoLines: { v: 1, pos: { '999001|1': { lines: [] } } }, budgetConsultation: { path: '/x' } };
    const backup = JSON.parse(toJsonText(buildBackup(stored, { appVersion: '1.80.0', now: NOW }).file));
    assert.deepEqual(backup.budgetFile, { name: 'budget.csv', year: '2026', lines: [{ id: 'BL-00006', label: 'Consultants', amount: 64000 }] });
    assert.ok(!/budgetLedger|budgetPoLines|budgetConsultation/.test(JSON.stringify(backup)), 'VDoc\'s ledger, the POs\' lines and the link stay in this browser');
    const plan = planImport(backup, {}, { language: 'en', now: NOW, unlocked: true });
    assert.equal(plan.inFile.budgets, 1);
    const { updates, added } = applyImport(plan, { templates: new Set(), budgets: true }, {}, { now: NOW + 1 });
    assert.deepEqual(updates.budgetFile, { ...file, at: NOW + 1 });
    assert.equal(added.budgets, 1);
    const here = planImport(backup, { budgetFile: file }, { language: 'en', now: NOW, unlocked: true });
    assert.equal(applyImport(here, { templates: new Set(), budgets: true }, { budgetFile: file }, { now: NOW }).updates.budgetFile, undefined, 'one here is kept');
  });
});

describe('budgets from VDoc: the organization\'s settings', () => {
  const base = { format: 'po-boost-organization', version: 2, talentia: { url: 'https://finance.example.org', signInName: 'acme' } };
  it('reads budgets.lineRef and budgets.vdoc strictly, exports them, and merges them field by field', () => {
    const { settings } = parseOrgSettings({ ...base, budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true }, vdoc: { scope: 'uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget', ledger: 'Tableau Budget' }, other: 1 } });
    assert.deepEqual(settings.budgets, { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true }, vdoc: { scope: 'uril://vdoc/workflowContainer/Org/WF/Budget:0/Budget', ledger: 'Tableau Budget' } });
    assert.deepEqual(exportOrgSettings(settings).budgets, settings.budgets);
    assert.equal(lineRefOf(settings).pattern.test('BL-00006'), true);
    const problem = (budgets, version = 2) => parseOrgSettings({ ...base, version, budgets }).problems?.[0]?.key;
    assert.equal(problem({ lineRef: { pattern: '(' } }), 'org.err.budgetsPattern');
    assert.equal(problem({ lineRef: { pattern: 'x'.repeat(201) } }), 'org.err.budgetsPattern');
    assert.equal(problem({ lineRef: { searchLabels: 'yes' } }), 'org.err.budgets');
    assert.equal(problem({ vdoc: { scope: 'https://elsewhere' } }), 'org.err.budgetsScope');
    assert.equal(problem([]), 'org.err.budgets');
    assert.equal(problem({ lineRef: {} }, 1), 'org.err.budgetsVersion');
    assert.equal(parseOrgSettings({ ...base, budgets: {} }).settings.budgets, undefined, 'empty: none');
    const added = parseOrgAddition({ version: 2, budgets: { lineRef: { pattern: '^X-\\d+$' } } });
    const merged = mergeOrgRaw(exportOrgSettings(settings), added.raw, { who: 'add-1' });
    assert.deepEqual(merged.raw.budgets, { lineRef: { pattern: '^X-\\d+$' }, vdoc: settings.budgets.vdoc });
    assert.equal(merged.sources['budgets.lineRef'], 'add-1');
    assert.equal(parseOrgAddition({ version: 1, budgets: {} }).problems[0].key, 'org.err.budgetsVersion');
  });
  it('reads budgets.vdoc.app (1.87): a VDoc application name, never the purchase order application; kept, exported and merged', () => {
    const vdoc = { url: 'https://vdoc.example.org', ordersApp: 'orders-app-1', process: 'OrderProcess', listBlock: 'OrderList', listTitle: 'My orders', sentState: 'Order mail sent' };
    const { settings } = parseOrgSettings({ ...base, vdoc, budgets: { vdoc: { app: ' budget-follow-up-0 ' } } });
    assert.deepEqual(settings.budgets, { vdoc: { app: 'budget-follow-up-0' } });
    assert.equal(settings.version, 2);
    assert.deepEqual(exportOrgSettings(settings).budgets, settings.budgets);
    const problem = (app) => parseOrgSettings({ ...base, vdoc, budgets: { vdoc: { app } } }).problems?.[0];
    for (const bad of ['orders-app-1', '..', 'a/b', 'x'.repeat(81), 12, 'app?x=1']) assert.deepEqual(problem(bad), { key: 'org.err.budgetsApp', path: 'budgets.vdoc.app' }, String(bad));
    assert.equal(parseOrgSettings({ ...base, vdoc, budgets: { vdoc: { app: '' } } }).settings.budgets, undefined, 'empty: none');
    const added = parseOrgAddition({ version: 2, budgets: { vdoc: { app: 'budget-app-2' } } });
    const merged = mergeOrgRaw(exportOrgSettings(settings), added.raw, { who: 'add-1' });
    assert.deepEqual(merged.raw.budgets.vdoc, { app: 'budget-app-2' });
    const clash = mergeOrgRaw(exportOrgSettings(settings), parseOrgAddition({ version: 2, budgets: { vdoc: { app: 'orders-app-1' } } }).raw, { who: 'add-2' });
    assert.equal(parseOrgSettings(clash.raw).problems?.[0]?.key, 'org.err.budgetsApp', 'the merge is checked as a whole');
  });
});
