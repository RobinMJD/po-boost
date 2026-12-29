import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { parseVdocOrderList, parseVdocDocument, parseVdocTasks, parseVdocInvoices, vdocPoOfInvoice, isVdocSignInPage, vdocNumber, vdocUser } from '../../../extension/lib/vdoc/parse.js';
import { inTurn } from '../../../extension/lib/vdoc/queue.js';
import { overBudget } from '../../../extension/ui/approval.js';
import { samePerson, waitingFromDocument, isFinalVdocState, pruneKnown } from '../../../extension/lib/vdoc/service.js';
import { createVdocConnect } from '../../../extension/lib/vdoc/connect.js';
import { renderVdocList, renderVdocOtherPage, renderVdocDocument, renderVdocTasks, renderVdocSignedOut, VDOC_USER, DIRECT_REPORT } from '../../mock-talentia/vdoc.mjs';
import { setVdocSettings } from '../../../extension/lib/vdoc/settings.js';
import { VDOC_LABELS } from '../../../extension/lib/vdoc/labels.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';

const ORIGIN = 'https://vdoc.example.test';

// The VDoc names of the mock's organization (lib/vdoc/settings.js), as PO Boost sets them at start.
before(() => setVdocSettings(mockOrganization(ORIGIN).vdoc));
after(() => setVdocSettings(null));

// Mock orders as the mock server keeps them: a list row (raw), lines, a VDoc document id and an optional VDoc record.
function order(po, status, vdoc, extra = {}) {
  return {
    docId: String(93000 + Number(po) % 1000),
    vdoc,
    lines: [{ libelle: `Line of ${po}`, fkArticle: 'TEST-CATEGORY', montantHT: 1200 }],
    raw: {
      numeroEngagement: po, statusEngagement: status, montantEngage: 1200, dateEngagement: '2026-11-26', fkSociete: '999100',
      fkNature: 'AUTRE', fkCodeService: 'IT_MOCK', fkFournisseur: 'F000001', raisonSocialeTiers: 'MOCK SUPPLIER', libelle: `PO ${po}`,
      texteEntete: 'Header <note> & co', ...extra,
    },
  };
}

describe('VDoc budget figures (1.93.1)', () => {
  it('warns only when a budget is exceeded, not when it is used to the full', () => {
    assert.equal(overBudget({ usedPct: 100, available: 0 }), false);
    assert.equal(overBudget({ usedPct: 100, available: 40 }), false);
    assert.equal(overBudget({ usedPct: 101, available: -5 }), true);
    assert.equal(overBudget({ usedPct: 101, available: null }), true);
    assert.equal(overBudget({ usedPct: null, available: null }), false);
  });
});

describe('VDoc signed out and tasks (2026-11-27 capture)', () => {
  it('recognizes VDoc\'s answer to a signed-out browser, and only that', () => {
    assert.equal(isVdocSignInPage(renderVdocSignedOut()), true);
    for (const page of [renderVdocList({ origin: ORIGIN, orders: [order('96001', '8')] }), renderVdocOtherPage({ origin: ORIGIN }), renderVdocDocument({ origin: ORIGIN, order: order('96001', '8') })]) {
      assert.equal(isVdocSignInPage(page), false);
    }
    // A signed-in page that merely mentions the address (a link, say) is not the sign-in page.
    assert.equal(isVdocSignInPage(`<strong class="username">John DOE <i></i></strong><a href="/vdoc/navigation/openid-connect-auth?url=x">x</a>`), false);
  });

  it('reads the user\'s tasks by their column names, with each task\'s document and activity', () => {
    // As the workplace's task list (observed): header row, then cells, "Etape à traiter" without data-vdp-th.
    const row = (doc, act, ref, step) => `<tr id="" class=""><td nowrap="true" class="cell1 " ><a href="/vdoc/easysite/workplace/plugin:sys.process/edit-document/${doc}?activity=${act}"  target="_self" class="postaction">${ref}</a></td>`
      + `<td class="cell1 has-title "  data-vdp-th="Titre">Validation des commandes</td><td class="cell1 has-title "  data-vdp-th="Date de création">26/11/2026 18:34</td>`
      + `<td class="cell1 " >${step}</td><td class="cell1 has-title "  data-vdp-th="A traiter par">${VDOC_USER}</td><td class="cell1 has-title "  data-vdp-th="A traiter depuis">27/11/2026 09:10</td></tr>`;
    const head = '<tr><th><div class="unsorted"><a>Référence</a></div></th><th><div><a>Titre</a></div></th><th><div><a>Date de création</a></div></th>'
      + '<th><div><a>Etape &agrave; traiter</a></div></th><th><div class="">A traiter par</div></th><th><div><a>A traiter depuis</a></div></th></tr>';
    const page = renderVdocOtherPage({ origin: ORIGIN, title: 'Mes tâches à traiter' }).replace(/<div class="empty">[\s\S]*?<\/div>/,
      `<table class="table">${head}${row(93001, 700001, 'CDE_2026_11_000001', 'Pr&eacute;paration du mail Commande')}${row(93002, 700002, 'CDE_2026_11_000002', 'Validation Niveau 1')}${row(93001, 700001, 'dup', 'dup')}</table>`);
    const tasks = parseVdocTasks(page);
    assert.equal(tasks.ok, true);
    assert.deepEqual(tasks.tasks.map((x) => [x.docId, x.activityId, x.reference, x.step, x.since]), [
      ['93001', '700001', 'CDE_2026_11_000001', 'Préparation du mail Commande', '27/11/2026 09:10'],
      ['93002', '700002', 'CDE_2026_11_000002', 'Validation Niveau 1', '27/11/2026 09:10'],
    ], 'each task once');
    assert.equal(parseVdocTasks(renderVdocList({ origin: ORIGIN, orders: [order('96001', '8')] })).ok, false, 'never read from another page');
    const mock = parseVdocTasks(renderVdocTasks({ origin: ORIGIN, orders: [order('96001', '8', { waitingFor: [VDOC_USER] }), order('96002', '8')] }));
    assert.deepEqual(mock.tasks.map((x) => [x.docId, x.activityId, x.poNumber]), [['93001', '793001', '96001']], 'the mock\'s page reads the same way');
    assert.deepEqual(parseVdocTasks(renderVdocOtherPage({ origin: ORIGIN, title: 'Mes tâches à traiter' })), { ok: true, title: 'Mes tâches à traiter', user: VDOC_USER, tasks: [] });
  });

  it('reads "Mes tâches à traiter" as VDoc shows it: the link reads "Accéder", the PO number is in the order\'s title', () => {
    // Observed 2026-11-27 (PO 96001's e-mail task), every value made up here.
    const head = '<tr><th><div class="unsorted"><a>Societe</a></div></th><th><div class="unsorted"><a>No de Commande</a></div></th><th><div class="">A traiter par</div></th>'
      + '<th><div class="unsorted"><a>A traiter pour le / Retard</a></div></th></tr>';
    const row = '<tr id="" class=""><td nowrap="true" class="cell1 "  data-vdp-th="Societe"><a href="/vdoc/easysite/workplace/plugin:sys.process/edit-document/93003?activity=700003"  target="_self" class="postaction">Acc&eacute;der</a></td>'
      + '<td class="cell1 has-title "  data-vdp-th="No de Commande">Commande No 96003 du 26/11/2026 Fournisseur : F000001 - MOCK SUPPLIER</td>'
      + `<td class="cell1 has-title "  data-vdp-th="A traiter par">${VDOC_USER}</td><td class="cell1 has-title "  data-vdp-th="A traiter pour le / Retard"></td></tr>`;
    const page = renderVdocOtherPage({ origin: ORIGIN, title: 'Mes tâches à traiter' }).replace(/<div class="empty">[\s\S]*?<\/div>/, `<table class="table">${head}${row}</table>`);
    assert.deepEqual(parseVdocTasks(page).tasks.map((x) => [x.docId, x.activityId, x.poNumber, x.assignee, x.step]), [['93003', '700003', '96003', VDOC_USER, '']]);
  });
});

describe('VDoc pages (the mock\'s templates, as observed on 2026-11-26)', () => {
  it('reads the order list: the shown category, its rows, who they wait for, and the paging', () => {
    const list = parseVdocOrderList(renderVdocList({ origin: ORIGIN, orders: [order('96001', '8'), order('96002', '2'), order('96003', '0')] }));
    assert.equal(list.ok, true);
    assert.equal(list.user, VDOC_USER);
    assert.deepEqual(list.categories, [
      { label: 'Attente Validation Direct Report', count: 1, selected: true },
      { label: 'Mail Commande envoyé', count: 1, selected: false },
      { label: 'Tous', count: 2, selected: false },
    ]);
    assert.deepEqual(list.range, { from: 1, to: 1, total: 1 });
    const [row] = list.rows;
    assert.equal(list.rows.length, 1, 'only the shown category');
    assert.deepEqual([row.poNumber, row.docId, row.state, row.waitingFor, row.directReport, row.validators],
      ['96001', '93001', 'Attente Validation Direct Report', [DIRECT_REPORT], DIRECT_REPORT, []]);
    assert.deepEqual([row.amountEur, row.amount, row.currency, row.supplier], [1200, 1200, 'EUR', 'F000001 - MOCK SUPPLIER']);
    assert.equal(row.pdf.name, 'CDE_96001.pdf');
  });

  it('reads all rows when VDoc shows "Tous", and several people waiting', () => {
    const list = parseVdocOrderList(renderVdocList({
      origin: ORIGIN, category: 'Tous',
      orders: [order('96001', '8', { waitingFor: ['Jane ROE', 'Max POE'] }), order('96002', '2')],
    }));
    assert.deepEqual(list.rows.map((r) => r.poNumber), ['96001', '96002']);
    assert.deepEqual(list.rows[0].waitingFor, ['Jane ROE', 'Max POE']);
    assert.deepEqual(list.rows[1].validators, [{ level: 1, name: DIRECT_REPORT }]);
  });

  it('accepts only the order list: an empty list is a list, another VDoc page or an order page never is', () => {
    const empty = parseVdocOrderList(renderVdocList({ origin: ORIGIN, orders: [] }));
    assert.deepEqual([empty.ok, empty.rows.length, empty.categories.length], [true, 0, 0]);
    const tasks = parseVdocOrderList(renderVdocOtherPage({ origin: ORIGIN }));
    assert.deepEqual([tasks.ok, tasks.title], [false, 'Mes tâches à traiter']);
    assert.equal(parseVdocOrderList(renderVdocDocument({ origin: ORIGIN, order: order('96001', '8') })).ok, false);
    assert.equal(parseVdocOrderList('<html><body>Liste des Commandes où je suis intervenu</body></html>').ok, false, 'a menu link is not the page');
  });

  it('reads an order page: step, state, approval circuit, comments, history, budget, lines and PDF', () => {
    const doc = parseVdocDocument(renderVdocDocument({
      origin: ORIGIN,
      order: order('96001', '8', {
        step: 'Validation Niveau 2', circuit: ['Jane ROE', 'Max POE'], comments: { 1: 'OK <b>for me</b>' },
        history: [
          { decision: 'Demande de validation', by: 'System Administrator', at: '26/11/2026 18:34', as: 'Utilisateur' },
          { decision: 'Valider', by: 'Jane ROE', at: '27/11/2026 09:10', as: 'Valideur Niveau 1' },
        ],
        budget: { global: [{ name: 'CC-TEST-1 / PRJ-TEST', budget: 1250000, committed: 1175000.75 }], categories: [{ name: '7) Honoraires', budget: 500000, committed: 520000.5 }] },
      }),
    }));
    assert.equal(doc.ok, true);
    assert.deepEqual([doc.poNumber, doc.step, doc.process, doc.state, doc.user], ['96001', 'Validation Niveau 2', 'Validation des commandes', 'Attente Validation Direct Report', VDOC_USER]);
    assert.match(doc.reference, /^CDE_2026_11_096001$/);
    assert.deepEqual(doc.approvers, [{ level: 1, name: 'Jane ROE' }, { level: 2, name: 'Max POE' }], 'empty levels are left out');
    assert.deepEqual(doc.approverComments, [{ level: 1, text: 'OK <b>for me</b>' }], 'text, never markup');
    assert.deepEqual(doc.history.map((e) => [e.decision, e.by, e.at, e.as]), [
      ['Demande de validation', 'System Administrator', '26/11/2026 18:34', 'Utilisateur'],
      ['Valider', 'Jane ROE', '27/11/2026 09:10', 'Valideur Niveau 1'],
    ]);
    assert.deepEqual(doc.budget.global, [{ name: 'CC-TEST-1 / PRJ-TEST', budget: 1250000, committed: 1175000.75, usedPct: 94, available: 74999.25 }]);
    assert.deepEqual(doc.budget.categories, [{ name: '7) Honoraires', budget: 500000, committed: 520000.5, usedPct: 104, available: -20000.5 }]);
    assert.deepEqual(doc.details, {
      company: '999100 - MOCK COMPANY', amountEur: 1200, nature: 'AUTRE - AUTRE', service: 'IT_MOCK', supplier: 'FRS / F000001 - MOCK SUPPLIER',
      creator: VDOC_USER, deliveryAddress: '1 rue de la Paix, 75002 PARIS', date: '26/11/2026', supplierEmail: '',
    });
    assert.equal(doc.headerNote, 'Header <note> & co');
    assert.deepEqual(doc.lines.map((l) => [l.label, l.amount, l.date]), [['Line of 96001', 1200, '26/11/2026']]);
    assert.deepEqual([doc.pdf.name, doc.pdf.size], ['CDE_96001.pdf', '12,0 Ko']);
    assert.match(doc.pdf.key, /^\d+:-[a-z0-9]+$/);
    assert.deepEqual(waitingFromDocument(doc), ['Max POE'], 'the approver of the current level');
  });

  it('the PO PDF is the PO\'s own file, never an annex (1.95)', () => {
    const page = renderVdocDocument({ origin: ORIGIN, order: order('96001', '8') });
    const link = (key, name) => `<a href="/vdoc/navigation?Controller=DownloadDBFile&amp;key=${key}">${name} (1,0 Ko)</a>`;
    const preview = (key) => `<object class="pdf-preview " type="application/pdf" data="/vdoc/navigation?Controller=DownloadDBFile&amp;key=${key}&amp;inline=true"></object>`;
    const annexes = (...links) => `<div class="title">Documents Annexes</div><table><tr><td>${links.join('')}</td></tr></table>`;
    const pdfFor = (files) => parseVdocDocument(page.replace(/<div class="title">Documents Annexes<\/div>[\s\S]*?<div class="attachment">[\s\S]*?<\/div>/, files)).pdf?.name ?? null;

    assert.equal(parseVdocDocument(page).pdf.name, 'CDE_96001.pdf', 'the annex comes first on the page');
    assert.equal(pdfFor(annexes(link('1:-a', 'Quote.pdf')) + link('1:-b', 'Cde_96001.pdf')), 'Cde_96001.pdf');
    assert.equal(pdfFor(annexes(link('1:-a', 'Cde_96001.pdf')) + preview('1:-a')), null, 'an annex, whatever its name');
    assert.equal(pdfFor(link('1:-a', 'Terms.pdf') + link('1:-b', 'Cde_96001.pdf') + preview('1:-a')), 'Cde_96001.pdf', 'the preview shows something else');
    assert.equal(pdfFor(link('1:-a', 'Terms.pdf') + preview('1:-a')), 'Terms.pdf', 'what VDoc previews, no file being named after the PO');
    assert.equal(pdfFor(link('1:-a', 'Terms.pdf') + link('1:-b', 'Cde_96002.pdf')), null, 'no guess');
    // Never a file named after another PO, previewed or not.
    assert.equal(pdfFor(link('1:-a', 'Cde_96002.pdf') + preview('1:-a')), null);
    // A name lacking the number is shown before it opens.
    assert.equal(parseVdocDocument(page.replace(/<div class="title">Documents Annexes<\/div>[\s\S]*?<div class="attachment">[\s\S]*?<\/div>/,
      link('1:-a', 'Terms.pdf') + preview('1:-a'))).pdf.unsure, true);
    assert.equal(parseVdocDocument(page).pdf.unsure, undefined);
    // The annex list's own tables are all annexes.
    const nested = `<div class="title">Documents Annexes</div><table><tr><td><table><tr><td>x</td></tr></table></td><td>${link('1:-a', 'Terms.pdf')}</td></tr></table>`;
    assert.equal(pdfFor(nested + preview('1:-a')), null, 'an annex after a nested table');
    // Annexes under another title: one of several files is not guessed.
    const renamed = `<div class="title">Other files</div><table><tr><td>${link('1:-a', 'Terms.pdf')}${link('1:-b', 'Quote.pdf')}</td></tr></table>`;
    assert.equal(pdfFor(renamed + preview('1:-a')), null);
  });

  it('an order page is not an order list, and a list is not an order page', () => {
    assert.equal(parseVdocDocument(renderVdocList({ origin: ORIGIN, orders: [order('96001', '8')] })).ok, false);
    assert.equal(parseVdocDocument('').ok, false);
  });

  it('reads decisions only, not the open task a task\'s page shows', () => {
    // The e-mail step's page (observed 2026-11-27): the request, then "Tâche à traiter depuis le … Par …".
    const doc = parseVdocDocument('<h1><span  class="document-label-task">Préparation du mail Commande</span></h1>'
      + '<div class="action-summary">Décision \'<strong>Demande de validation</strong>\' Par <strong>System Administrator</strong> Le <strong>26/11/2026 18:34</strong> En tant que <strong>Utilisateur</strong>\r\n</div>'
      + `<div class="action-summary">Tâche à traiter depuis le <strong>27/11/2026 10:25</strong> Par <strong>${VDOC_USER}</strong></div>`);
    assert.deepEqual(doc.history.map((e) => [e.decision, e.by, e.at, e.as]), [['Demande de validation', 'System Administrator', '26/11/2026 18:34', 'Utilisateur']]);
  });

  it('reads each section under its own title, never under a PO\'s title or note saying the same (1.64.4)', () => {
    const read = (raw) => parseVdocDocument(renderVdocDocument({ origin: ORIGIN, order: order('96001', '8', undefined, raw) }));
    const plain = read({});
    assert.deepEqual([plain.budget.global.length, plain.budget.categories.length, plain.lines.length], [1, 1, 1]);
    for (const title of ['Budget Global', 'Avancement budgétaire par catégorie', 'Détail des lignes de commande']) {
      const doc = read({ libelle: title, texteEntete: title });
      assert.deepEqual([doc.budget, doc.lines, doc.headerNote], [plain.budget, plain.lines, title], title);
    }
    // A field is never a section's title, even one before the sections with a table after it.
    const page = renderVdocDocument({ origin: ORIGIN, order: order('96001', '8') }).replace('<div class="title">Budget Global</div>',
      '<div class="readonly-field" data-vdp-sysname="Commentaire_X">Avancement budg&eacute;taire par cat&eacute;gorie</div>'
      + '<table><tr><td>Category</td><td>Budget</td></tr><tr><td>Made up</td><td>1</td></tr></table>$&');
    assert.deepEqual(parseVdocDocument(page).budget, plain.budget);
  });

  it('reads a page holding a character reference that names no character (1.64.4)', () => {
    const doc = parseVdocDocument(renderVdocDocument({ origin: ORIGIN, order: order('96001', '8') }).replace('data-vdp-sysname="Texte_ENT">', '$&&#x110000; '));
    assert.match(doc.headerNote, /^&#x110000; Header/);
    const list = parseVdocOrderList(renderVdocList({ origin: ORIGIN, orders: [order('96001', '8')] }).replace('</body>', '<p>&#9999999;</p></body>'));
    assert.deepEqual([list.ok, list.rows.length], [true, 1]);
  });

  it('reads VDoc numbers in every format it uses', () => {
    assert.equal(vdocNumber('1 250 000,00'), 1250000);
    assert.equal(vdocNumber('-20 000,50 '), -20000.5);
    assert.equal(vdocNumber('21 850.00 EUR'), 21850);
    assert.equal(vdocNumber('21850'), 21850);
    assert.equal(vdocNumber('104 %'), 104);
    assert.equal(vdocNumber('\u00a0'), null);
    assert.equal(vdocNumber('n/a'), null);
  });
});

describe('VDoc invoice table (1.95, optional organization settings)', () => {
  const columns = { poColumn: 'PO Number', linkColumn: 'Invoice Number' };
  const link = (path) => `<a href='${path}' target='_blank'>INV-TEST-1</a>`;
  const app = '/vdoc/easysite/workplace/applications';
  const table = (rows) => JSON.stringify({ definition: {}, rows: rows.map(([po, path]) => ({ 'PO Number': po, 'Invoice Number': link(path) })) });

  it('keeps each PO\'s invoice pages, VDoc\'s own only; anything else is a failed read', () => {
    const pages = parseVdocInvoices(table([
      ['999001', `${app}/invoices-1/InvoiceProcess/edit-document/11`], ['999001', `${ORIGIN}${app}/invoices-1/InvoiceProcess/edit-document/12`],
      ['999001', `${app}/invoices-1/InvoiceProcess/edit-document/11`], ['', `${app}/invoices-1/InvoiceProcess/edit-document/13`],
      ['999002', `https://elsewhere.example.test${app}/invoices-1/InvoiceProcess/edit-document/14`], ['999003', '/vdoc/other'],
    ]), columns, ORIGIN);
    assert.deepEqual([...pages], [['999001', [`${app}/invoices-1/InvoiceProcess/edit-document/11`, `${app}/invoices-1/InvoiceProcess/edit-document/12`]]]);
    assert.equal(parseVdocInvoices(JSON.stringify({ error: { message: 'x' } }), columns, ORIGIN), null);
    assert.equal(parseVdocInvoices('<html></html>', columns, ORIGIN), null);
    assert.equal(parseVdocInvoices(JSON.stringify({ rows: [{ Other: '1' }] }), columns, ORIGIN), null, 'not that table');
    assert.equal(parseVdocInvoices(JSON.stringify({ rows: [] }), columns, ORIGIN).size, 0);
  });

  it('takes the PO\'s document from an invoice page\'s link, written unquoted and broken; never a guess between two', () => {
    const orders = `${app}/purchase-orders-1`;
    const html = (ids) => ids.map((id) => `<a href=https:/vdoc.example.test${orders}/PurchaseProcess/edit-document/${id}>PO</a>`).join('');
    assert.equal(vdocPoOfInvoice(html([501]), orders), '501');
    assert.equal(vdocPoOfInvoice(html([501, 501]), orders), '501');
    assert.equal(vdocPoOfInvoice(html([501, 502]), orders), null);
    assert.equal(vdocPoOfInvoice('<a href="/vdoc/easysite/workplace/applications/invoices-1/InvoiceProcess/edit-document/9">x</a>', orders), null);
  });
});

describe('VDoc labels from the organization settings (1.81)', () => {
  const base = mockOrganization(ORIGIN).vdoc;
  after(() => setVdocSettings(base));
  const page = (html, renames) => Object.entries(renames).reduce((out, [from, to]) => out.split(from).join(to), html);

  it('reads the list by the labels the settings give, and only by them once given', () => {
    const html = page(renderVdocList({ origin: ORIGIN, orders: [order('96001', '8')] }), { 'Cost Center': 'Test centre', Fournisseur: 'Test supplier' });
    setVdocSettings(base);
    const [plain] = parseVdocOrderList(html).rows;
    assert.deepEqual([plain.poNumber, plain.supplier], ['96001', ''], 'a renamed column is not read by its default');
    setVdocSettings({ ...base, labels: { 'list.costCenter': 'Test centre', 'list.supplier': 'Test supplier' } });
    const [row] = parseVdocOrderList(html).rows;
    assert.equal(row.supplier, 'F000001 - MOCK SUPPLIER');
    assert.equal(row.poNumber, '96001', 'the other columns keep their defaults');
  });

  it('reads an order page whose sections and fields are named otherwise', () => {
    const html = page(renderVdocDocument({
      origin: ORIGIN,
      order: order('96001', '8', { circuit: ['Jane ROE'], budget: { global: [{ name: 'CC-TEST-1', budget: 1000, committed: 250 }], categories: [] } }),
    }), { 'Budget Global': 'Test budget', 'Valideur Niveau': 'Test approver', 'Etat du document': 'Test state' });
    setVdocSettings({ ...base, labels: { 'doc.budgetGlobal': 'Test budget', 'doc.approver': 'Test approver', 'doc.approverComments': 'Commentaires Test approver', 'doc.state': 'Test state' } });
    const doc = parseVdocDocument(html);
    assert.equal(doc.ok, true);
    assert.equal(doc.state, 'Attente Validation Direct Report');
    assert.deepEqual(doc.approvers, [{ level: 1, name: 'Jane ROE' }]);
    assert.deepEqual(doc.budget.global.map((r) => [r.name, r.budget, r.committed]), [['CC-TEST-1', 1000, 250]]);
  });

  it('takes a label as text, never as a pattern, and ignores keys it does not know', () => {
    setVdocSettings({ ...base, labels: { 'doc.budgetGlobal': '.*(', 'no.such': 'x' } });
    const doc = parseVdocDocument(renderVdocDocument({ origin: ORIGIN, order: order('96001', '8') }));
    assert.equal(doc.ok, true);
    assert.deepEqual(doc.budget.global, []);
    assert.equal(Object.hasOwn(VDOC_LABELS, 'no.such'), false);
  });
});

describe('VDoc pages holding several lists, and pages read one at a time (1.99)', () => {
  const content = (page) => page.slice(page.indexOf('<h1', page.indexOf('class="panel-content"')), page.indexOf('</body>'));
  // A tasks list, the order list and the canceled orders one after the other, as VDoc can answer.
  const mixed = (list) => {
    const tasks = renderVdocTasks({ origin: ORIGIN, orders: [order('96009', '8', { waitingFor: [VDOC_USER] })] });
    const canceled = renderVdocList({ origin: ORIGIN, orders: [order('96008', '8'), order('96007', '8')], category: 'Tous' })
      .replace('<h1>Liste des Commandes où je suis intervenu</h1>', '<h1>Liste des Commandes annulées</h1>');
    return tasks.replace('</body>', `${content(list)}${content(canceled)}</body>`);
  };

  it('reads each list only from its own part of the page', () => {
    const page = mixed(renderVdocList({ origin: ORIGIN, orders: [order('96001', '8'), order('96002', '2')], category: 'Tous' }));
    const list = parseVdocOrderList(page);
    assert.deepEqual([list.ok, list.rows.map((r) => r.poNumber), list.range], [true, ['96001', '96002'], { from: 1, to: 2, total: 2 }]);
    assert.equal(list.categories.find((c) => c.selected).count, 2);
    const tasks = parseVdocTasks(page);
    assert.deepEqual([tasks.ok, tasks.tasks.map((x) => x.poNumber)], [true, ['96009']]);
    const empty = parseVdocOrderList(mixed(renderVdocList({ origin: ORIGIN, orders: [] })));
    assert.deepEqual([empty.ok, empty.rows, empty.categories, empty.range], [true, [], [], null], 'an empty list stays empty');
  });

  it('knows a signed-in page without any list from a signed-out one', () => {
    const page = renderVdocList({ origin: ORIGIN, orders: [] });
    const bare = `${page.slice(0, page.indexOf('<div class="panel-content">'))}</body></html>`;
    assert.deepEqual([parseVdocOrderList(bare).ok, parseVdocTasks(bare).ok, vdocUser(bare)], [false, false, VDOC_USER]);
    assert.equal(vdocUser(renderVdocSignedOut()), '');
  });

  it('lets the next page go after one that failed, and serves first the one the user waits for', async () => {
    const order_ = [];
    let release;
    const running = inTurn(() => new Promise((resolve) => { release = resolve; }));
    const failed = assert.rejects(inTurn(async () => { order_.push('failed'); throw new Error('signed out'); }));
    const background = inTurn(async () => order_.push('background'));
    const user = inTurn(async () => order_.push('user'), { first: true });
    setTimeout(() => release(), 0);
    await Promise.all([running, failed, background, user]);
    assert.deepEqual(order_, ['user', 'failed', 'background']);
  });
});

describe('a VDoc page made to be slow to read (1.64.4)', () => {
  // Each took seconds (a page of unclosed tags read again from each one, a comment's level from the page's start).
  const quick = (what, read) => {
    const started = performance.now();
    const out = read();
    assert.ok(performance.now() - started < 250, `${what}: ${Math.round(performance.now() - started)} ms`);
    return out;
  };
  // Under the list's own title: its rows are read only from there.
  const under = (title, rows) => `<div class="panel-content">\n<h1>${title}</h1>${rows}`;
  const inList = (rows) => under('Liste des Commandes où je suis intervenu', rows);

  it('reads unclosed tags once', () => {
    assert.equal(quick('document', () => parseVdocDocument('<h2 '.repeat(51200))).ok, false);
    assert.equal(quick('document title', () => parseVdocDocument(`${'<title>'.repeat(40000)}`)).poNumber, '');
    assert.equal(quick('list titles', () => parseVdocOrderList(inList('<h1>'.repeat(40000)))).rows.length, 0);
    assert.deepEqual(quick('list', () => parseVdocOrderList(inList('<tr '.repeat(51200)))).rows, []);
    assert.deepEqual(quick('list cells', () => parseVdocOrderList(inList(`<tr>${'<td data-vdp-th="Etat">'.repeat(20000)}</tr>`))).rows, []);
    const link = '<a href="/vdoc/easysite/workplace/plugin:sys.process/edit-document/93001?activity=700001">';
    assert.equal(quick('tasks', () => parseVdocTasks(under('Mes tâches à traiter', `<tr><td>${link}${'<a>'.repeat(20000)}</td></tr>`))).tasks.length, 1);
  });

  it('reads each comment\'s level in one pass over the page', () => {
    const levels = '<div class="title">Commentaires Valideur Niveau 1</div><div data-vdp-sysname="Commentaire_A">a</div>'
      + '<div class="title">Commentaires Valideur Niveau 2</div><div data-vdp-sysname="Commentaire_B">b</div><div data-vdp-sysname="Commentaire_C">c</div>';
    assert.deepEqual(parseVdocDocument(`<div data-vdp-sysname="Commentaire_0">z</div>${levels}`).approverComments,
      [{ level: null, text: 'z' }, { level: 1, text: 'a' }, { level: 2, text: 'b' }, { level: 2, text: 'c' }]);
    assert.equal(quick('comments', () => parseVdocDocument(levels.repeat(2000))).approverComments.length, 6000);
  });
});

describe('VDoc helpers', () => {
  it('matches a person whatever the name order, case or accents', () => {
    assert.equal(samePerson('DOE John', 'John DOE'), true);
    assert.equal(samePerson('ROE Jérôme', 'jerome roe'), true);
    assert.equal(samePerson('ROE Jane', 'Jane DOE'), false);
    assert.equal(samePerson('', ''), false);
    assert.equal(samePerson('Jane ROE', null), false);
  });

  it('knows who a document waits for: the approver of its validation level, then the requester once approved', () => {
    const approvers = [{ level: 1, name: 'Jane ROE' }];
    assert.deepEqual(waitingFromDocument({ step: 'Validation Niveau 1', approvers }), ['Jane ROE']);
    assert.deepEqual(waitingFromDocument({ step: 'Validation Niveau 3', approvers }), [], 'no approver at that level');
    // PO 96001 once approved (observed): its e-mail is the task of its creator.
    assert.deepEqual(waitingFromDocument({ state: 'Commande validée', step: 'Commande', approvers, details: { creator: VDOC_USER } }), [VDOC_USER]);
    assert.deepEqual(waitingFromDocument({ state: 'Mail Commande envoyé', step: 'Terminé', approvers, details: { creator: VDOC_USER } }), [], 'sent: nobody');
  });

  it('keeps a bounded, valid memory of PO documents', () => {
    const now = Date.now();
    const kept = pruneKnown({
      96001: { docId: '93001', state: 'x', at: now },
      96002: { docId: '93002/../x', state: 'x', at: now },
      abc: { docId: '93003', at: now },
      96004: { docId: '93004', at: now - 6 * 365 * 24 * 3600 * 1000 },
      96005: { docId: '93005', at: now - 400 * 24 * 3600 * 1000 },
    });
    assert.deepEqual(Object.keys(kept), ['96001', '96005']);
    assert.equal(isFinalVdocState('Mail Commande envoyé'), true);
    assert.equal(isFinalVdocState('Attente Validation Direct Report'), false);
  });
});

// ---------------------------------------------------------------- connecting to VDoc

const VDOC_HOME = `${ORIGIN}/vdoc/easysite/workplace`;
const SIGN_IN = `${ORIGIN}/vdoc/navigation/openid-connect-auth?url=${encodeURIComponent(`${VDOC_HOME}/applications/purchase-orders-1/index?block=OrdersList`)}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function fakeTabs() {
  let next = 500;
  const calls = [];
  return {
    calls,
    open: async (url) => { const id = next++; calls.push(['open', id, url]); return { id }; },
    show: async (id) => { calls.push(['show', id]); return true; },
    close: async (id) => { calls.push(['close', id]); },
    back: async () => { calls.push(['back']); },
  };
}

function setupConnect({ answers = ['ok'], timeoutMs = 1000, idleMs = 30 } = {}) {
  const tabs = fakeTabs();
  const queue = [...answers];
  const refreshes = [];
  const vdoc = {
    state: { status: 'signed_out' },
    refresh: async (opts) => {
      refreshes.push(opts);
      vdoc.state = { status: queue.length > 1 ? queue.shift() : queue[0] };
      return vdoc.state;
    },
  };
  const events = { connected: 0, changes: [] };
  const connect = createVdocConnect({
    api: {}, tabs, vdoc, vdocOrigin: ORIGIN, entryUrl: async () => SIGN_IN, timeoutMs, idleMs, debounceMs: 1,
    onChange: (s) => events.changes.push(s), onConnected: () => { events.connected += 1; },
  });
  const load = (tabId, url) => connect.onTabUpdated(tabId, { status: 'complete' }, { id: tabId, url });
  const loading = (tabId) => connect.onTabUpdated(tabId, { status: 'loading' }, { id: tabId });
  return { tabs, vdoc, connect, events, refreshes, load, loading };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('connecting to VDoc', () => {
  it('opens VDoc\'s sign-in in a background tab of the group and closes it once VDoc answers, never shown', async () => {
    const { tabs, connect, events, load, loading, refreshes } = setupConnect();
    const done = connect.start();
    await settle();
    assert.deepEqual(tabs.calls[0], ['open', 500, SIGN_IN]);
    load(500, undefined);
    loading(500);
    load(500, `${ORIGIN}/vdoc/navigation/openid-connect-redirect?code=x&state=y`);
    loading(500);
    await settle();
    assert.deepEqual([tabs.calls.length, refreshes.length], [1, 0], 'Microsoft and VDoc\'s hand-offs are not VDoc pages');
    load(500, VDOC_HOME);
    assert.equal(await done, true);
    assert.deepEqual(tabs.calls.slice(1), [['close', 500]]);
    assert.equal(events.connected, 1);
    assert.equal(connect.state, null);
  });

  it('Microsoft waiting for the user brings the tab forward; once VDoc answers it closes and PO Boost comes back', async () => {
    const { tabs, connect, events, load } = setupConnect();
    const done = connect.start({ wait: true });
    await settle();
    load(500, undefined);
    await wait(60);
    assert.deepEqual(tabs.calls.slice(1), [['show', 500]]);
    assert.deepEqual(connect.state, { tabId: 500, shown: true, need: null });
    load(500, VDOC_HOME);
    assert.equal(await done, true, 'waited for the end');
    assert.deepEqual(tabs.calls.slice(2), [['close', 500], ['back']]);
    assert.equal(events.connected, 1);
  });

  it('VDoc loading but still refusing is said in PO Boost first: the tab is not shown until asked for, then checked again', async () => {
    const { tabs, connect, events, load } = setupConnect({ answers: ['signed_out', 'ok'] });
    const done = connect.start();
    await settle();
    load(500, VDOC_HOME);
    assert.equal(await done, false);
    assert.deepEqual(connect.state, { tabId: 500, shown: false, need: 'refused' });
    assert.ok(!tabs.calls.some(([c]) => c === 'show'));
    await connect.visit();
    assert.deepEqual(tabs.calls.at(-1), ['show', 500]);
    load(500, VDOC_HOME);
    await settle();
    assert.equal(events.connected, 1);
    assert.deepEqual(tabs.calls.slice(-2), [['close', 500], ['back']]);
    assert.equal(connect.state, null);
  });

  it('a user taken to the tab is brought back to PO Boost when VDoc then needs more than signing in', async () => {
    const { tabs, connect, load } = setupConnect({ answers: ['signed_out'] });
    connect.start();
    await settle();
    load(500, undefined);
    await wait(60);
    load(500, VDOC_HOME);
    await settle();
    assert.deepEqual(tabs.calls.slice(1), [['show', 500], ['back']]);
    assert.equal(connect.state.need, 'refused');
  });

  it('nothing happening in time is said in PO Boost, the tab left where it is', async () => {
    const { tabs, connect } = setupConnect({ timeoutMs: 20 });
    assert.equal(await connect.start(), false);
    assert.equal(connect.state.need, 'slow');
    assert.ok(!tabs.calls.some(([c]) => c === 'show'));
  });

  it('a second Connect shows the tab instead of opening another one', async () => {
    const { tabs, connect } = setupConnect();
    connect.start();
    await settle();
    await connect.start();
    assert.equal(tabs.calls.filter(([c]) => c === 'open').length, 1);
    assert.ok(tabs.calls.some(([c, id]) => c === 'show' && id === 500));
  });

  it('the tab closed by the user ends the attempt and VDoc is checked once', async () => {
    const { connect, refreshes } = setupConnect({ answers: ['signed_out'] });
    const done = connect.start({ wait: true });
    await settle();
    connect.onTabRemoved(500);
    assert.equal(await done, false);
    assert.equal(connect.state, null);
    assert.deepEqual(refreshes, [{ force: true }]);
  });

  it('VDoc opened in another tab connects too, while VDoc was not readable', async () => {
    const { connect, events, refreshes, load, vdoc } = setupConnect();
    load(77, VDOC_HOME);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(refreshes.length, 1);
    assert.equal(events.connected, 1);
    vdoc.state = { status: 'ok' };
    load(77, VDOC_HOME);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(refreshes.length, 1, 'nothing to do once VDoc is readable');
    load(78, 'https://elsewhere.example.test/vdoc/easysite/workplace');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(refreshes.length, 1, 'only VDoc\'s own host');
  });
});
