import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { markedReceived, receivingClosed, closedParams, stageOf, filtersOf, routeOf, closedStateOf, closedEntries, orderFromLedger, closedLife, closedEntryOf, closedFiltersOf, columnsOf, columnsSetting, withColumns, DEFAULT_COLUMNS, exportColumnsOf, exportColumnsSetting, withExportColumns } from '../../../extension/lib/stages.js';
import { poLifecycle } from '../../../extension/lib/lifecycle.js';
import { recordOrders } from '../../../extension/lib/ledger.js';

const TODAY = '2026-11-18';
const order = (status, extra = {}, raw = {}) => ({
  number: '96001', company: '999001', status, amount: 1000, received: 0, description: 'Data', date: '2026-09-01',
  raw: { dateValidation: status === '2' ? '2026-09-02' : '', isSolde: 'false', isBloque: 'false', dateReception: '', ...raw }, ...extra,
});
const life = (o, extra = {}) => poLifecycle({ order: o, today: TODAY, ...extra });
const stageFilters = (l) => [stageOf(l), [...filtersOf(l)].sort()];

describe('purchase orders by stage', () => {
  it('in approval until the supplier has the PO; active once approved; closed once received in full', () => {
    assert.deepEqual(stageFilters(life(order('0'))), ['approval', ['entry', 'inApproval']]);
    assert.deepEqual(stageFilters(life(order('8'))), ['approval', ['inApproval', 'waiting']]);
    const email = { state: 'Commande validée', step: 'Commande', waitingFor: ['John DOE'] };
    assert.deepEqual(stageFilters(life(order('2'), { approval: email, vdoc: 'ok', isMe: (n) => n === 'John DOE' })), ['approval', ['email', 'inApproval', 'you']], 'the supplier e-mail still to send');
    assert.deepEqual(stageFilters(life(order('2'))), ['active', ['due', 'toReceive']], 'approved, VDoc says nothing of the e-mail: receipts happen');
    assert.deepEqual(stageFilters(life(order('2', { received: 300 }, { dateReception: '2026-11-03' }))), ['active', ['received', 'toReceive']]);
    assert.deepEqual(stageFilters(life(order('2', {}, { isBloque: 'true' }))), ['active', ['blocked', 'toReceive']]);
    assert.deepEqual(stageFilters(life(order('2', { received: 1000 }))), ['closed', []]);
    assert.equal(stageOf(life(order('9'))), 'approval', 'a status PO Boost does not know: to look at');
    assert.ok(filtersOf(life(order('9'))).has('attention'));
  });

  it('sends Talentia does not list: one to check needs attention, the others are closed', () => {
    const sent = { id: 'h1', poNumber: '96001', sentAt: 1, draft: { description: 'Data' } };
    assert.deepEqual(stageFilters(poLifecycle({ sent: { ...sent, phase: 'needs_attention' } })), ['approval', ['attention', 'inApproval']]);
    assert.equal(stageOf(poLifecycle({ sent, compared: 'full' })), 'closed');
  });

  it('opens what the address asks, including the addresses of earlier versions', () => {
    const q = (s) => routeOf(new URLSearchParams(s));
    assert.deepEqual(q('stage=active&filter=due'), { stage: 'active', filter: 'due' });
    assert.deepEqual(q('stage=active&filter=you'), { stage: 'active', filter: null }, 'a filter of another stage');
    assert.deepEqual(q('show=due'), { stage: 'active', filter: 'due' });
    assert.deepEqual(q('show=you'), { stage: 'approval', filter: 'you' });
    assert.deepEqual(q('show=receive'), { stage: 'active', filter: null });
    assert.deepEqual(q('tab=local'), { stage: 'drafts', filter: null });
    assert.deepEqual([q('stage=closed&filter=inFull'), q('stage=all&filter=toReceive'), q('stage=all&filter=notApproved')],
      [{ stage: 'closed', filter: 'inFull' }, { stage: 'all', filter: 'toReceive' }, { stage: 'all', filter: null }], 'Closed and All filters (1.65)');
    assert.deepEqual(routeOf(new URLSearchParams(''), 'closed'), { stage: 'closed', filter: null });
    assert.deepEqual(routeOf(null, 'bogus'), { stage: 'active', filter: null });
  });

  it('keeps the POs Talentia\'s lists no longer show, the latest gone first, and says how they ended as far as the lists said', () => {
    const NOW = Date.parse('2026-11-27T12:00:00');
    const listed = [order('2', { number: '1', amount: 500, received: 500 }), order('2', { number: '2', received: 400 }), order('8', { number: '3' }),
      order('2', { number: '4', received: 100 }, { isSolde: 'true', dateReception: '2026-10-30', receptionBy: 'jdoe' }), order('2', { number: '5', company: '999002' })];
    let stored = recordOrders(null, listed, { company: '999001', now: NOW - 3 * 864e5 });
    stored = recordOrders(stored, [listed[0]], { company: '999001', complete: true, now: NOW - 864e5 });
    stored = recordOrders(stored, [], { company: '999001', complete: true, now: NOW });
    const gone = closedEntries(stored, { company: '999001' });
    assert.deepEqual(gone.map((e) => [e.number, closedStateOf(e)]), [['1', 'received'], ['4', 'closed'], ['3', 'beforeApproval'], ['2', 'left']]);
    const o = orderFromLedger(gone[1]);
    assert.deepEqual([o.number, o.amount, o.received, o.raw.dateReception, o.raw.receptionBy, o.raw.isSolde, o.goneAt], ['4', 1000, 100, '2026-10-30', 'jdoe', true, NOW - 864e5]);
    const l = closedLife(gone[3]);
    assert.deepEqual([stageOf(l), l.title.key, l.byId.receipt.status, l.hint.params.received], ['closed', 'lc.closed.left', 'unknown', 400]);
    assert.equal(closedLife(gone[0]).byId.receipt.status, 'done');
  });

  it('says what Talentia\'s lists of POs received in full and closed POs say (1.52): which list, its last receipt or closing day', () => {
    const row = (source, raw, received = 10000) => ({ company: '999001', number: '95521', amount: 11400, received, status: '3', source, raw: { dateReception: '2026-11-30', receptionBy: 'jroe', ...raw } });
    const received = closedEntryOf(row('received', { isSolde: 'false' }, 11400));
    assert.deepEqual([received.listedAs, closedStateOf(received), received.goneAt], ['received', 'received', null]);
    const life = closedLife(received);
    assert.deepEqual([life.title.key, life.note.key, life.note.params.date, life.hint.key, life.tone], ['lc.closed.received', 'lc.closed.lastOn', '2026-11-30', 'lc.closed.receivedListed', 'ok']);
    // Marked received by Talentia (status 3) with less received than ordered (1.72): not received in full.
    const marked = closedEntryOf(row('received', { isSolde: 'false' }));
    assert.equal(closedStateOf(marked), 'marked');
    const markedLife = closedLife(marked);
    assert.deepEqual([markedLife.title.key, markedLife.title.params.pct, markedLife.tone, markedLife.hint.key, markedLife.hint.params.missing, markedLife.byId.receipt.status],
      ['lc.closed.marked', 88, 'warn', 'lc.closed.markedListed', 1400, 'attention']);
    assert.deepEqual([...closedFiltersOf(markedLife)], ['marked']);
    const closed = closedEntryOf(row('closed', { isSolde: 'true', dateSolde: '2026-12-02' }));
    assert.deepEqual([closed.listedAs, closedStateOf(closed), closed.closedOn, closedLife(closed).note.key, closedLife(closed).hint.params.closedOn], ['closed', 'closed', '2026-12-02', 'lc.closed.closedOn', '2026-12-02']);
  });

  it('says receiving closed, with what will never be received, after a final receipt (1.77.1: status 3 and isBloque); a receipt of everything left stays received in full', () => {
    const row = (raw, received) => ({ company: '999001', number: '97831', amount: 80750, received, status: '3', source: 'received', raw: { dateReception: '2026-12-15', receptionBy: 'jdoe', isSolde: 'false', ...raw } });
    const final = closedEntryOf(row({ isBloque: 'true' }, 61625));
    assert.equal(closedStateOf(final), 'final');
    const life = closedLife(final);
    assert.deepEqual([life.title.key, life.title.params.missing, life.tone, life.hint.key, life.hint.params.missing, life.byId.receipt.status, life.byId.receipt.final],
      ['lc.closed.final', 19125, 'muted', 'lc.closed.finalListed', 19125, 'done', true]);
    assert.deepEqual([...closedFiltersOf(life)], ['final']);
    assert.equal(closedParams(final, (n) => `€${n}`).missing, '€19125');
    // Everything received by it: receiving closed all the same, nothing said never received.
    assert.equal(closedLife(closedEntryOf(row({ isBloque: 'true' }, 80750))).title.key, 'lc.closed.finalNone');
    // A list row (its raw flag): never marked received.
    assert.equal(markedReceived(row({ isBloque: 'true' }, 61625)), null);
    assert.equal(receivingClosed(row({ isBloque: 'true' }, 61625)), true);
    // A receipt of everything left (Réception totale): received in full, as before; closed (Soldé) wins.
    assert.equal(closedStateOf(closedEntryOf(row({ isBloque: 'false' }, 80750))), 'received');
    assert.equal(closedStateOf(closedEntryOf({ ...row({ isBloque: 'true', isSolde: 'true' }, 61625), source: 'closed' })), 'closed');
  });

  it('keeps what Talentia\'s lists of POs received in full and closed POs say (1.65): Closed shows them with the POs gone, by their filters', () => {
    const NOW = Date.parse('2026-12-08T12:00:00');
    const row = (number, source, raw = {}, extra = {}) => order(source === 'closed' ? '2' : '3', { number, source, received: 1000, ...extra }, raw);
    let stored = recordOrders(null, [order('2', { number: '1', received: 400 }), order('8', { number: '2' }), order('2', { number: '3', received: 200 })],
      { company: '999001', now: NOW - 6 * 864e5 });
    stored = recordOrders(stored, [order('2', { number: '3', received: 200 })], { company: '999001', complete: true, now: NOW - 5 * 864e5 });
    stored = recordOrders(stored, [row('4', 'received', { dateReception: '2026-11-30' }), row('5', 'closed', { isSolde: 'true', dateSolde: '2026-12-05' }, { received: 600 })],
      { company: '999001', complete: true, now: NOW, lists: 'closed' });
    const ended = closedEntries(stored, { company: '999001' });
    assert.deepEqual(ended.map((e) => [e.number, e.listedAs || '', closedStateOf(e)]),
      [['5', 'closed', 'closed'], ['2', '', 'beforeApproval'], ['1', '', 'left'], ['4', 'received', 'received']], 'by when they ended; not 3, still to receive');
    assert.equal(orderFromLedger(ended[0]).goneAt, new Date('2026-12-05T00:00:00').getTime(), 'the day Talentia closed it');
    assert.deepEqual(ended.map((e) => [...closedFiltersOf(closedLife(e))]), [['closedOut'], ['notApproved'], [], ['inFull']]);
    // Status 3 (Réceptionné) is received in full only when its amounts say so (1.72): else marked received.
    assert.equal(closedStateOf({ status: '3', amount: 1000, received: 900, goneAt: NOW }), 'marked');
    assert.equal(closedStateOf({ status: '3', amount: 1000, received: 999.995, goneAt: NOW }), 'received', 'within a cent');
  });

  it('shows the columns chosen for each stage: the PO, its description and where it stands always; nothing a stage does not offer', () => {
    assert.deepEqual(columnsOf({}, 'active'), [...DEFAULT_COLUMNS.active]);
    const settings = withColumns({ lang: 'fr' }, 'active', ['lastReceiptBy', 'number', 'approval', 'received', 'received']);
    assert.deepEqual(settings, { lang: 'fr', columns: { active: ['number', 'description', 'lastReceiptBy', 'received', 'month'] } }, 'month: always shown');
    assert.deepEqual(columnsOf(settings, 'approval'), [...DEFAULT_COLUMNS.approval], 'another stage keeps its own');
    assert.deepEqual(withColumns(settings, 'active', null), { lang: 'fr' }, 'back to the usual ones');
    assert.deepEqual(columnsSetting({ closed: ['createdBy'], bogus: ['x'], all: 'no' }), { closed: ['number', 'description', 'createdBy', 'closed'] });
    assert.equal(columnsSetting({ all: 'no' }), null);
  });

  it('exports the columns chosen for each stage: any it offers, in any order, the PO and its description only when ticked; with the last choice', () => {
    assert.deepEqual(exportColumnsOf({}, 'active'), { ids: null, use: 'shown' }, 'nothing chosen: the columns shown');
    const settings = withExportColumns({ lang: 'fr' }, 'active', { ids: ['supplierCode', 'remaining', 'approval', 'remaining', 'number', 7], use: 'chosen' });
    assert.deepEqual(settings, { lang: 'fr', exportColumns: { active: { ids: ['supplierCode', 'remaining', 'number'], use: 'chosen' } } }, 'not offered in Active, twice, not a column: left out');
    assert.deepEqual(exportColumnsOf(settings, 'active'), { ids: ['supplierCode', 'remaining', 'number'], use: 'chosen' });
    assert.deepEqual(exportColumnsOf(settings, 'all'), { ids: null, use: 'shown' }, 'another stage keeps its own');
    assert.deepEqual(exportColumnsOf(withExportColumns(settings, 'active', { ids: ['nature'], use: 'shown' }), 'active'), { ids: ['nature'], use: 'shown' }, 'kept, the columns shown used');
    assert.deepEqual(withExportColumns(settings, 'active', { ids: [], use: 'chosen' }), { lang: 'fr' }, 'none ticked: forgotten');
    assert.deepEqual(exportColumnsSetting({ all: { ids: ['nature'], use: 'bogus' }, closed: ['nature'], bogus: { ids: ['nature'] }, active: { ids: Array(61).fill('nature') } }),
      { all: { ids: ['nature'], use: 'shown' } });
    assert.equal(exportColumnsSetting([]), null);
  });
});
