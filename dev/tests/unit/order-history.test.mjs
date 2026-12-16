// lib/order-history.js: a PO's receipts and invoices as Talentia's "Révision" page lists them (observed 2026-11-30), and
// an invoice's link to a capture service the organization's settings name, the only kind PO Boost opens.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { historyOf, invoiceLink, setInvoiceLinks, invoiceLinkServices } from '../../../extension/lib/order-history.js';

const po = { number: '95223', id: '90000122', received: 38000 };
const fact = (id, number, date, amount, piece, files = true) => ({ niveau: 'FACT', id, identifier: number, date, montant1: 0, montant2: 0, montant3: amount, idPiece: piece, pieceJointe: files, nextItemRevisions: '' });
const link = (r) => ({ niveau: r.niveau, id: r.id, identifier: r.identifier });
// As Talentia lists them: the PO, then each receipt followed by the invoices matched to it (two for the first one).
const f1 = fact('34102', '0000000102', '2026-08-07', 1200, '670102');
const f2 = fact('34101', '0000000101', '2026-08-07', 22799.97, '670101');
const f3 = fact('34108', '0000000108', '2026-09-02', 13999.98, '670108', false);
const rows = [
  { niveau: 'CMD', id: '90000122', identifier: '95223', date: '2026-07-15', montant1: 120000, montant2: 38000, montant3: 37999.95 },
  { niveau: 'RECEP', id: '90000122', identifier: '1', date: '2026-07-24', montant2: 24000, montant3: 23999.97, nextItemRevisions: [link(f1), link(f2)] },
  f1, f2,
  { niveau: 'RECEP', id: '90000122', identifier: '2', date: '2026-08-28', montant2: 14000, montant3: 13999.98, nextItemRevisions: [link(f3)] },
  f3,
];

describe('a PO\'s history in Talentia', () => {
  it('gives each receipt (its number, day and amount) with the invoices matched to it', () => {
    const h = historyOf(rows, po);
    assert.deepEqual(h.receipts.map((r) => [r.n, r.day, r.amount, r.invoiced, r.invoices.map((i) => i.number)]), [
      [1, '2026-07-24', 24000, 23999.97, ['0000000102', '0000000101']],
      [2, '2026-08-28', 14000, 13999.98, ['0000000108']],
    ]);
    assert.deepEqual(h.receipts[0].invoices[0], { id: '34102', number: '0000000102', day: '2026-08-07', amount: 1200, piece: '670102', files: true, receipt: 1 });
    assert.equal(h.receipts[1].invoices[0].files, false);
    assert.deepEqual([h.received, h.invoiced, h.consistent], [38000, 37999.95, true]);
    assert.equal(historyOf(rows, { ...po, received: 40000 }).consistent, false, 'its receipts do not add up to what the list says');
    assert.deepEqual(historyOf(rows.slice(0, 1), po).receipts, [], 'nothing received yet');
  });

  it('is not this PO\'s, or not understood: nothing of it is used', () => {
    assert.equal(historyOf(rows, { ...po, number: '95224' }), null);
    assert.equal(historyOf(rows, { ...po, id: '1' }), null);
    assert.equal(historyOf(rows.slice(1), po), null, 'no PO row');
    assert.equal(historyOf([...rows, { niveau: 'AVOIR', id: '1' }], po), null, 'a kind of row never seen');
    assert.equal(historyOf([...rows, { ...rows[1] }], po), null, 'the same receipt twice');
    assert.equal(historyOf([rows[0], { ...rows[1], date: '' }], po), null);
    assert.equal(historyOf([rows[0], { ...f1, idPiece: '../x' }], po), null);
    assert.equal(historyOf(null, po), null);
  });

  it('opens an invoice only through a document link of a service the settings name', () => {
    const links = [{ name: 'Invoices', hosts: ['*.invoices.example'], pathPrefix: '/core/document/viewFile/' }, { name: 'Archive', hosts: ['archive.example.net'], pathPrefix: '/doc/' }];
    const ok = 'https://eu1.invoices.example/core/document/viewFile/eyJhcHBsaWNhdGlvbklkIjoiYzIzIiwiZmlsZUlkIjo0OTF9';
    assert.deepEqual(invoiceLink(ok, links), { url: ok, name: 'Invoices' });
    assert.deepEqual(invoiceLink(`${ok}==`, links), { url: `${ok}==`, name: 'Invoices' });
    assert.deepEqual(invoiceLink('https://archive.example.net/doc/A-1', links), { url: 'https://archive.example.net/doc/A-1', name: 'Archive' });
    for (const bad of [
      ok.replace('https:', 'http:'), ok.replace('eu1.invoices.example', 'invoices.example.evil.example'), ok.replace('eu1.invoices.example', 'eu1.invoices.example:8443'),
      ok.replace('eu1.invoices.example', 'invoices.example'), ok.replace('eu1.invoices.example', 'eu1xinvoices.example'),
      `${ok}?next=https://evil.example`, `${ok}?`, `${ok}#x`, ok.replace('https://', 'https://user:pw@'), ok.replace('/viewFile/', '/deleteFile/'),
      'https://eu1.invoices.example/core/document/viewFile/../../admin', 'https://eu1.invoices.example/core/document/viewFile/a/b',
      'https://eu1.invoices.example/core/document/viewFile/%2e%2e', 'https://eu1.invoices.example/core/document/viewFile/..', 'https://eu1.invoices.example/core/document/viewFile/',
      'https://sub.archive.example.net/doc/A-1', 'file://D:\\Talentia\\a.pdf', 'javascript:alert(1)', '', null,
    ]) assert.equal(invoiceLink(bad, links), null, String(bad));
    // None built in: without settings naming a service, no link opens.
    setInvoiceLinks(undefined);
    assert.deepEqual(invoiceLinkServices(), []);
    assert.equal(invoiceLink(ok), null);
    setInvoiceLinks(links);
    assert.equal(invoiceLink(ok)?.name, 'Invoices');
    setInvoiceLinks(null);
  });
});
