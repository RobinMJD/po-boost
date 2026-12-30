import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  paymentNumber, paymentDate, parsePaymentRows, mergePayments, savedRows, invoiceState, totalsByCurrency, invoicesToCheck, supplierDelays, budgetInvoices,
  companiesByPo, invoiceMatch,
} from '../../../extension/lib/vdoc/payments.js';
import { coverageText } from '../../../extension/ui/payments.js';
import { todayIso } from '../../../extension/lib/format.js';

const ORIGIN = 'https://vdoc.example.test';
const SOURCE = {
  linkColumn: 'Invoice', poColumn: 'PO',
  payments: { supplierColumn: 'Supplier', amountColumn: 'Amount', currencyColumn: 'Currency', dueDateColumn: 'Due', paymentDateColumn: 'Paid', fiscalYearColumn: 'FY', typeColumn: 'Type' },
};
const invoiceRow = (n, over = {}) => ({
  PO: '999001', Invoice: `<a href='${ORIGIN}/vdoc/easysite/workplace/applications/test/invoices/edit-document/${n}'>INV-TEST-${n}</a>`,
  Supplier: 'SUP-TEST-1', Amount: '1 200,50', Currency: 'eur', Due: '15/03/2026', Paid: '', FY: '2026', Type: 'Invoice', ...over,
});
const table = (rows, extra = {}) => JSON.stringify({ rows, definition: { columns: Object.keys(invoiceRow(1)).map((name) => ({ name })) }, ...extra });
const row = (over = {}) => ({ po: '999001', number: 'INV-TEST-1', path: '', supplier: 'ACME', amount: 100, currency: 'EUR', due: '2026-03-10', paid: null, fy: '2026', type: '', ...over });

describe("VDoc's invoice payments", () => {
  it('reads amounts and dates as the table writes them', () => {
    assert.deepEqual(['1 234,56', '1,234.56', '1.234.567', '(12.50)', '-3', 'EUR 9', 'n/a', ''].map(paymentNumber), [1234.56, 1234.56, 1234567, -12.5, -3, 9, null, null]);
    assert.deepEqual(['1,234', '12.345', '(1,234)', '19 440,00', '0,500', '1234,567', 1234.567].map(paymentNumber), [1234, 12345, -1234, 19440, 0.5, 1234.567, 1234.567]);
    assert.deepEqual(['05/01/2026', '31/02/2026', '2026-01-05', '05.01.2026', '2026-01-05 00:00', '', 'soon'].map((d) => paymentDate(d)), ['2026-01-05', null, '2026-01-05', '2026-01-05', '2026-01-05', null, null]);
  });

  it('never calls an invoice unpaid or overdue on a date it cannot read', () => {
    const read = (over) => parsePaymentRows(table(over.map((o, i) => invoiceRow(i + 1, o))), SOURCE, ORIGIN);
    const states = (rows) => rows.map((r) => invoiceState(r, '2026-12-28').kind);
    assert.deepEqual(states(read([{ Paid: 'June' }, { Due: 'June' }, { Paid: '&nbsp;', Due: '-' }, { Paid: '2026-04-01' }])), ['paidUnread', 'dueUnread', 'noDue', 'paid']);
    // One date the table writes month first: no slashed date of it is read as day first.
    const us = read([{ Due: '03/04/2026' }, { Due: '11/15/2026' }, { Due: '', Paid: '2026-04-01' }]);
    assert.deepEqual([states(us), us[0].due], [['dueUnread', 'dueUnread', 'paid'], null]);
    assert.deepEqual(invoicesToCheck(read([{ Paid: 'June' }]), '2026-12-28').overdue, []);
  });

  it('reads one row per invoice, and refuses a table without the payment columns', () => {
    const rows = parsePaymentRows(table([invoiceRow(1), invoiceRow(1), invoiceRow(2, { PO: '', Paid: '14/03/2026' })]), SOURCE, ORIGIN);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      po: '999001', number: 'INV-TEST-1', path: '/vdoc/easysite/workplace/applications/test/invoices/edit-document/1', supplier: 'SUP-TEST-1', amount: 1200.5, currency: 'EUR',
      due: '2026-03-15', paid: null, fy: '2026', type: 'Invoice', entity: '', repeated: 2,
    });
    assert.deepEqual([rows[1].po, rows[1].paid, rows[1].repeated], ['', '2026-03-14', undefined]);
    // The company of each invoice, when the settings name its column.
    const withEntity = { ...SOURCE, payments: { ...SOURCE.payments, entityColumn: 'Entity' } };
    assert.equal(parsePaymentRows(table([invoiceRow(1, { Entity: '999100 - ACME' })]), withEntity, ORIGIN)[0].entity, '999100 - ACME');
    assert.equal(parsePaymentRows(JSON.stringify({ error: { message: 'unknown table' } }), SOURCE, ORIGIN), null);
    const bare = invoiceRow(3);
    delete bare.Due;
    assert.equal(parsePaymentRows(JSON.stringify({ rows: [bare] }), SOURCE, ORIGIN), null);
  });

  it('keeps the rows of earlier years, marked as no longer listed', () => {
    const first = mergePayments(null, [row({ fy: '2025', number: 'INV-TEST-0' })], 1000, 't');
    const next = mergePayments(first, [row()], 2000, 't');
    const saved = savedRows(next);
    assert.deepEqual(saved.map((r) => [r.number, r.stale, r.readAt]).sort(), [['INV-TEST-0', true, 1000], ['INV-TEST-1', false, 2000]]);
    assert.deepEqual(savedRows(mergePayments(next, [row()], 3000, 'other table')).map((r) => r.number), ['INV-TEST-1']);
    // Each year's own read date is said, not the last one for all of them.
    const at = (ts) => new Date(ts).toTimeString().slice(0, 5);
    const later = [{ ...saved[0], readAt: 60e3 }, { ...saved[1], readAt: 3600e3 }];
    assert.equal(coverageText({ rows: later, readAt: 3600e3 }), `VDoc’s list: fiscal year 2025 read ${todayIso(new Date(60e3))} ${at(60e3)}; fiscal year 2026 read ${todayIso(new Date(3600e3))} ${at(3600e3)}.`);
  });

  it('never takes an incomplete list for the whole one, and keeps every row of the last read', () => {
    const rows = parsePaymentRows(table([invoiceRow(1)], { numberOfRows: 3 }), SOURCE, ORIGIN);
    assert.deepEqual(rows.partial, { got: 1, total: 3 });
    assert.equal(parsePaymentRows(table([invoiceRow(1)], { numberOfRows: 1 }), SOURCE, ORIGIN).partial, undefined);
    const first = mergePayments(null, [row(), row({ number: 'INV-TEST-2', amount: 200 })], 1000, 't');
    const saved = savedRows(mergePayments(first, [row({ paid: '2026-03-01' })], 2000, 't', { partial: true }));
    assert.deepEqual(saved.map((r) => [r.number, r.paid, r.stale]), [['INV-TEST-1', '2026-03-01', false], ['INV-TEST-2', null, true]]);
    const many = Array.from({ length: 5200 }, (_, i) => row({ number: `N-${i}`, fy: i % 2 ? '' : '2026' }));
    assert.equal(savedRows(mergePayments(first, many, 3000, 't')).length, 5200);
  });

  it('never counts an invoice corrected since both as it was and as it is, after a partial read', () => {
    const after = (before, now) => savedRows(mergePayments(mergePayments(null, before, 1000, 't'), now, 2000, 't', { partial: true }))
      .map((r) => [r.number, r.amount, r.due, r.stale]).sort();
    const other = row({ number: 'INV-TEST-9', amount: 9 });
    const kept = ['INV-TEST-9', 9, '2026-03-10', true];
    assert.deepEqual(after([row(), other], [row({ amount: 120 })]), [['INV-TEST-1', 120, '2026-03-10', false], kept]);
    assert.deepEqual(after([row(), other], [row({ due: '2026-04-30' })]), [['INV-TEST-1', 100, '2026-04-30', false], kept]);
    // Two shares of one invoice, one corrected and the other not given: both kept, each once.
    const shares = [row({ amount: 50 }), row({ amount: 70, due: '2026-05-10' })];
    assert.deepEqual(after(shares, [row({ amount: 55 })]).map((r) => r[1]), [55, 70]);
    // Which share was corrected can't be told: the invoice as read now, never more.
    assert.deepEqual(after([row({ amount: 50 }), row({ amount: 70 })], [row({ amount: 75 })]).map((r) => r[1]), [75]);
    // Alike lines all count, and a credit note is never replaced by its invoice.
    assert.deepEqual(after([row(), row()], [row()]).map((r) => [r[1], r[3]]), [[100, false], [100, true]]);
    assert.deepEqual(after([row({ amount: -100, credit: true })], [row({ amount: 120 })]).map((r) => r[1]), [-100, 120]);
    // VDoc's link given by one read only is the same invoice; two different links are two invoices.
    const at = (path, more) => row({ path, ...more });
    assert.deepEqual(after([at('')], [at('/vdoc/a', { amount: 120 })]).map((r) => [r[1], r[3]]), [[120, false]]);
    assert.deepEqual(after([at('/vdoc/a')], [at('', { amount: 120 })]).map((r) => [r[1], r[3]]), [[120, false]]);
    assert.deepEqual(after([at('', { amount: 50 }), at('', { amount: 70, due: '2026-05-10' })], [at('/vdoc/a', { amount: 55 })]).map((r) => r[1]), [55, 70]);
    assert.deepEqual(after([at('/vdoc/a'), at('/vdoc/b', { amount: 200 })], [at('')]).map((r) => [r[1], r[3]]), [[100, false], [200, true]]);
    assert.deepEqual(after([at('/vdoc/a')], [at('/vdoc/b', { amount: 120 })]).map((r) => [r[1], r[3]]), [[100, true], [120, false]]);
    // The same link is the same invoice, whatever its number: corrected, its number too, it counts once.
    const said = (before, now) => after(before, now).map((r) => [r[1], r[3]]);
    assert.deepEqual(said([at('/vdoc/a')], [at('/vdoc/a', { number: 'INV-1B', amount: 120 })]), [[120, false]]);
    assert.deepEqual(said([at('/vdoc/a')], [at('/vdoc/a', { number: 'INV-1B', amount: 120, due: '2026-06-10' })]), [[120, false]]);
    // Split over two budget lines, one of them given again under the new number: the other stays.
    assert.deepEqual(said([at('/vdoc/a', { amount: 60 }), at('/vdoc/a', { amount: 40 })], [at('/vdoc/a', { number: 'INV-1B', amount: 60 })]), [[60, false], [40, true]]);
    // The link goes before the number: an invoice that took another one's old number does not replace it.
    assert.deepEqual(said([at('/vdoc/a'), at('/vdoc/b', { number: 'INV-2', amount: 200 })], [at('/vdoc/a', { number: 'INV-2', amount: 120 })]), [[120, false], [200, true]]);
  });

  it('takes a negative amount, or a type the settings name, as a credit note: subtracted and never due', () => {
    const source = { ...SOURCE, payments: { ...SOURCE.payments, creditNoteTypes: ['Credit note'] } };
    const rows = parsePaymentRows(table([invoiceRow(1, { Amount: -40 }), invoiceRow(2, { Amount: 30, Type: 'credit NOTE' }), invoiceRow(3, { Amount: 100 })]), source, ORIGIN);
    assert.deepEqual(rows.map((r) => [r.amount, !!r.credit]), [[-40, true], [-30, true], [100, false]]);
    const late = rows.map((r) => ({ ...r, paid: null, due: '2026-01-01' }));
    assert.deepEqual(late.map((r) => invoiceState(r, '2026-03-12').kind), ['credit', 'credit', 'overdue']);
    assert.deepEqual(totalsByCurrency(invoicesToCheck(late, '2026-03-12').overdue.map((x) => x.row)).map((s) => s.amount), [100]);
    assert.deepEqual(supplierDelays(late, '2026-03-12').left, 1);
  });

  it('gives each invoice one state', () => {
    const today = '2026-03-12';
    const kinds = [
      row({ paid: '2026-03-01' }), row({ paid: '2026-04-01' }), row(), row({ due: '2026-03-20' }), row({ due: null }), row({ stale: true }),
    ].map((r) => invoiceState(r, today));
    assert.deepEqual(kinds.map((s) => s.kind), ['paid', 'paymentDated', 'overdue', 'due', 'noDue', 'unknown']);
    assert.deepEqual([kinds[2].days, kinds[3].days], [2, 8]);
  });

  it('lists the invoices to check and never mixes currencies', () => {
    const rows = [
      row({ number: 'A', due: '2026-03-01' }), row({ number: 'B', due: '2026-03-20', currency: 'USD', amount: 40 }),
      row({ number: 'C', due: '2026-06-01' }), row({ number: 'D', po: '', paid: '2026-03-02' }), row({ number: 'E', stale: true, po: '' }),
    ];
    const check = invoicesToCheck(rows, '2026-03-12');
    assert.deepEqual([check.overdue, check.dueSoon, check.noPo].map((list) => list.map((x) => x.row.number)), [['A'], ['B'], ['D']]);
    assert.deepEqual(check.unknown.map((x) => x.row.number), ['E']);
    assert.deepEqual(totalsByCurrency(rows.slice(0, 2)), [{ currency: 'EUR', amount: 100, count: 1, noAmount: 0 }, { currency: 'USD', amount: 40, count: 1, noAmount: 0 }]);
  });

  it('averages payment delays by supplier from the invoices with both dates', () => {
    const out = supplierDelays([
      row({ paid: '2026-03-14' }), row({ paid: '2026-03-08' }), row({ paid: '2026-03-12', supplier: 'CONTOSO' }),
      row(), row({ due: null, paid: '2026-03-01' }), row({ paid: '2026-05-01' }),
    ], '2026-03-20');
    assert.deepEqual([out.count, out.left], [3, 3]);
    assert.deepEqual(out.suppliers, [{ supplier: 'CONTOSO', count: 1, late: 1, average: 2 }, { supplier: 'ACME', count: 2, late: 1, average: 1 }]);
  });

  it('shares invoiced and paid over budget lines, and counts what it cannot place', () => {
    const line = { id: 'BL-00001' };
    const other = { id: 'BL-00002' };
    const entry = (l, share, fy = 2026) => ({ line: l, fy, share, counted: { share } });
    const facts = [{ number: '999001' }, { number: '999002' }, { number: '999003' }];
    const allocate = (f) => ({ entries: f.number === '999001' ? [entry(line, 0.25), entry(other, 0.75)] : f.number === '999003' ? [entry(line, 1, 2025)] : [entry(null, 1)] });
    const out = budgetInvoices({
      rows: [
        row({ amount: 400, paid: '2026-03-01' }), row({ amount: -40 }), row({ po: '999002' }), row({ po: '999003' }), row({ po: '999009' }), row({ po: '' }), row({ currency: 'USD' }),
        row({ amount: null }),
      ],
      facts, allocate, fy: 2026, today: '2026-03-12',
    });
    assert.deepEqual([...out.lines], [[line, { invoiced: 90, paid: 100, unknown: 0 }], [other, { invoiced: 270, paid: 300, unknown: 0 }]]);
    assert.deepEqual(out.totals, { invoiced: 360, paid: 400, unknown: 0, count: 2, repeated: 0 });
    assert.deepEqual(Object.values(out.unmatched).map((l) => l.length), [1, 1, 0, 1, 1, 1, 1]);
  });

  it('lists what of an invoice is on no budget line or in another year, so that nothing of it is lost', () => {
    const line = { id: 'BL-00001' };
    const entry = (l, share, fy = 2026) => ({ line: l, fy, share, counted: { share } });
    const out = budgetInvoices({ rows: [row({ amount: 1000, fy: '' })], facts: [{ number: '999001' }], allocate: () => ({ entries: [entry(line, 0.6), entry(null, 0.1), entry(line, 0.3, 2027)] }), fy: 2026, today: '2026-03-12' });
    assert.deepEqual([out.totals.invoiced, out.unmatched.noLine.map((r) => r.amount), out.unmatched.otherYear.map((r) => r.amount)], [600, [100], [300]]);
  });

  it('says what is not known of an unpaid invoice of a year VDoc no longer lists, and of repeated rows', () => {
    const line = { id: 'BL-00001' };
    const allocate = () => ({ entries: [{ line, fy: 2026, share: 1, counted: { share: 1 } }] });
    const rows = [row({ amount: 100, stale: true, repeated: 2 }), row({ amount: 50, stale: true, paid: '2026-03-01' }), row({ amount: 10 })];
    const out = budgetInvoices({ rows, facts: [{ number: '999001' }], allocate, fy: 2026, today: '2026-03-12' });
    assert.deepEqual([...out.lines], [[line, { invoiced: 160, paid: 50, unknown: 100 }]]);
    assert.deepEqual([out.totals.unknown, out.totals.repeated], [100, 1]);
  });

  it('knows nothing of a fiscal year VDoc’s list was never read for, rather than 0', () => {
    const line = { id: 'BL-00001' };
    const allocate = () => ({ entries: [{ line, fy: 2026, share: 1, counted: { share: 1 } }] });
    const read = (rows) => budgetInvoices({ rows, facts: [{ number: '999001' }], allocate, fy: 2026, today: '2026-03-12' }).notRead;
    assert.deepEqual([read([row({ fy: '2027' })]), read([]), read([row(), row({ fy: '2027' })]), read([row({ fy: '' })])], [true, true, false, false]);
  });

  it("does not take another company's PO of the same number for this one", () => {
    const companies = companiesByPo(['999100|999001', '999200|999001', '999100|999002']);
    assert.deepEqual([
      invoiceMatch(row(), '999100', companies), invoiceMatch(row({ po: '999002' }), '999100', companies),
      invoiceMatch(row({ entity: '999100 - ACME' }), '999100', companies), invoiceMatch(row({ entity: '999200 - CONTOSO' }), '999100', companies),
    ], ['unsure', 'yes', 'yes', 'no']);
    const line = { id: 'BL-00001' };
    const allocate = () => ({ entries: [{ line, fy: 2026, share: 1, counted: { share: 1 } }] });
    // Only one of the two companies' POs is counted: without the entity, the number alone does not say it is that one.
    const read = (rows) => budgetInvoices({ rows, facts: [{ company: '999100', number: '999001' }], allocate, fy: 2026, today: '2026-03-12', companies });
    assert.deepEqual([read([row()]).unmatched.twoCompanies.length, read([row()]).totals.invoiced], [1, 0]);
    assert.equal(read([row({ entity: '999100 - ACME' })]).totals.invoiced, 100);
    assert.equal(read([row({ entity: '999200 - CONTOSO' })]).unmatched.unknownPo.length, 1);
  });

  it("shares each invoice over its PO's lines of the invoice's own fiscal year", () => {
    const line = { id: 'BL-00001' };
    const later = { id: 'BL-00002' };
    const allocate = () => ({ entries: [[line, 2026], [later, 2027]].map(([l, fy]) => ({ line: l, fy, share: 0.5, counted: { share: 0.5 } })) });
    const read = (fy, rows, fyStart = 1) => budgetInvoices({ rows, facts: [{ number: '999001' }], allocate, fy, fyStart, today: '2026-03-12' });
    const rows = [row({ amount: 300 }), row({ amount: 100, paid: '2026-03-01' })];
    assert.deepEqual([...read(2026, rows).lines], [[line, { invoiced: 400, paid: 100, unknown: 0 }]]);
    const next = read(2027, rows);
    assert.deepEqual([[...next.lines], next.unmatched.otherYear.length], [[], 2]);
    // "2026/27" for a year from April; a year the table's form can't tell is shared over the whole PO, as is one
    // the PO has no line for.
    assert.deepEqual(read(2026, [row({ fy: '2026/27' })], 4).totals.invoiced, 100);
    assert.deepEqual(read(2026, [row({ fy: '2027' })], 4).totals.invoiced, 50);
    assert.deepEqual(read(2026, [row({ fy: '2025' })]).totals.invoiced, 50);
  });
});
