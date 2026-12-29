// Entering a receipt (lib/talentia/receipt.js) against the local mock: Talentia's checks while entering, the one write,
// its check on Talentia's list, and the reads done once more when Talentia refuses an old page's.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { EngdeSession, receiptActionPath, receiptPath, cancelActionPath, cancelPath, revisionActionPath, revisionPath, pieceAttachmentsActionPath, pieceAttachmentsPath, listModeOf } from '../../../extension/lib/talentia/engde.js';
import { invoiceLink } from '../../../extension/lib/order-history.js';
import { DEMO_INVOICE_LINKS } from '../../../extension/lib/org-config.js';
import { ErrorKind, readOnceMore, TalentiaError } from '../../../extension/lib/talentia/http.js';
import { todayIso } from '../../../extension/lib/format.js';
import { createReceiptLedger } from '../../../extension/lib/receipt-ledger.js';
import { Receipt } from '../../../extension/lib/talentia/receipt.js';
import { receiptPlan } from '../../../extension/lib/receipt-plan.js';

const approved = (fields) => ({ statusEngagement: '2', montantReception: 0, ...fields });
// PO #90100 (the fixtures' sample): 27 days at 720,00; PO #94726: 97 at 1 000,00, 94 000,00 received before.
const days = (fields = {}) => approved({ numeroEngagement: '90100', montantEngage: 19440, lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }], ...fields });
const nearlyDone = () => approved({ numeroEngagement: '94726', montantEngage: 97000, montantReception: 94000, lines: [{ quantite: 97, prixUnitaire: 1000, montantHT: 97000 }] });

async function connected(t, scenario = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  // Its lists read: the approved POs, then Talentia's full list (1.66).
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service };
}
const requests = (mock, fragment) => mock.state.requests.filter((r) => r.path.includes(fragment));
const orderOf = (mock, po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);

describe('receipts: entering one (ENRDE, Réception partielle)', () => {
  it('follows only the exact "Réception partielle" action of the row', () => {
    const at = (url) => receiptActionPath({ url }, { id: '90000100', sid: '0.1' });
    const base = '/engagement/enggestion/engagement/enggestion/engEngagementLigne';
    assert.equal(at(`${base}/initSaisie.action?id=90000100&sessionId=0.1&FROM_MENU_RECEPTION_PARTIELLE=true`), receiptPath('90000100', '0.1'));
    for (const url of [
      `${base}/initSaisie.action?FROM_MENU_RECEPTION_TOTALE=true&id=90000100&sessionId=0.1&operation=create&push=true`,
      `${base}/initSaisie.action?FROM_MENU_RECEPTION_BLOCAGE=true&id=90000100&sessionId=0.1`,
      `${base}/receptionAnnulation.action?id=90000100&sessionId=0.1&push=true`,
      `${base}/initSaisie.action?id=1&sessionId=0.1&FROM_MENU_RECEPTION_PARTIELLE=true`,
      `${base}/initSaisie.action?id=90000100&sessionId=0.2&FROM_MENU_RECEPTION_PARTIELLE=true`,
      `${base}/initSaisie.action?id=90000100&sessionId=0.1&FROM_MENU_RECEPTION_PARTIELLE=true&push=true`,
      `https://elsewhere.example${base}/initSaisie.action?id=90000100&sessionId=0.1&FROM_MENU_RECEPTION_PARTIELLE=true`,
    ]) assert.equal(at(url), null, url);
  });

  it('checks each quantity with Talentia as it is entered, then books the receipt once and finds it on Talentia\'s list', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const receipt = await service.openReceipt(service.orders.find((o) => o.number === '90100'));
    assert.deepEqual([receipt.before, receipt.date, receipt.totals], [0, todayIso(), { ordered: 19440, expected: 19440, received: 0, remaining: 19440 }]);
    const [line] = receipt.lines;
    assert.deepEqual([line.quantity, line.unitPrice, line.expectedQuantity, line.expectedAmount, line.open], [27, 720, 27, 19440, true]);
    // The captured operations: change (quantity callback), then the row, on the receipt grid's own page.
    const before = mock.state.requests.length;
    const checked = await receipt.check(0, 5);
    assert.deepEqual([checked.status, checked.received, receipt.totals.received, receipt.totals.remaining, receipt.ready], [null, 3600, 3600, 15840, true]);
    const sent = JSON.parse(mock.state.requests.slice(before).find((r) => r.path.includes('ligneEng/updates')).body);
    assert.deepEqual(sent.operations.map((op) => [op.type, op.params.__controlPath, op.params.__tableAction]), [
      ['change', '/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action', '/engEngagementLigne/tableENRDE'],
      ['update', '/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action', '/engEngagementLigne/tableENRDE'],
    ]);
    assert.deepEqual([sent.operations[0].params.quantiteRecuValue, sent.operations[1].params.quantiteRecu], [5, '5,000']);
    assert.equal(orderOf(mock, '90100').raw.montantReception, 0, 'nothing saved while entering');

    const journal = [];
    const windows = requests(mock, 'dashboardFunction.action').length;
    const result = await receipt.submit({ journal: { start: (e) => journal.push(e), finish: (e) => journal.push(e) } });
    assert.deepEqual([result.outcome, result.amount, result.before, result.after, result.by, result.date], ['booked', 3600, 0, 3600, 'jdoe', todayIso()]);
    assert.equal(requests(mock, 'dashboardFunction.action').length - windows, 1, 'the list read before the write and after it in one window (1.64.1)');
    assert.deepEqual(journal.map((e) => [e.po, e.amount, e.outcome]), [['90100', 3600, 'sending'], ['90100', 3600, 'booked']]);
    assert.equal(requests(mock, 'tableENRDE.action').length, 1, 'one write');
    const write = requests(mock, 'tableENRDE.action')[0];
    assert.match(write.body, /receptEng=R%C3%A9ceptionner$/);
    assert.equal(orderOf(mock, '90100').raw.montantReception, 3600);
    assert.equal(receipt.ready, false, 'never twice');
    await assert.rejects(receipt.submit(), (err) => err.i18n?.key === 'err.receiptNotReady');
    assert.equal(requests(mock, 'receptionAnnulation').length, 0);
  });

  it('shows Talentia\'s own message for a quantity above what is still expected, and books nothing while a line is in error', async (t) => {
    const { mock, service } = await connected(t, { orders: [nearlyDone()] });
    const receipt = await service.openReceipt(service.orders.find((o) => o.number === '94726'));
    assert.deepEqual([receipt.before, receipt.totals.expected, receipt.lines[0].expectedQuantity], [94000, 3000, 3]);
    const line = await receipt.check(0, 100);
    assert.deepEqual([line.status, line.message, line.received], ['error', 'Le montant à réceptionner ne peut pas être supérieur au montant attendu', 100000]);
    assert.deepEqual([receipt.totals.received, receipt.totals.remaining, receipt.ready], [100000, -97000, false]);
    await assert.rejects(receipt.submit(), (err) => err.i18n?.key === 'err.receiptNotReady');
    assert.equal(requests(mock, 'tableENRDE.action').length, 0);
    // Corrected: what is left to receive, in full; the PO then leaves the list of POs to receive.
    assert.equal((await receipt.check(0, 3)).status, null);
    const result = await receipt.submit();
    assert.deepEqual([result.outcome, result.amount], ['left', 3000]);
    assert.equal(orderOf(mock, '94726').raw.montantReception, 97000);
  });

  it('sets the receipt date through the page\'s callback, and checks it on the list', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const receipt = await service.openReceipt(service.orders.find((o) => o.number === '90100'));
    assert.equal(await receipt.setDate('2026-12-01'), '2026-12-01');
    const call = requests(mock, 'onBonLivraisonReceptionChanged.jsp')[0];
    assert.equal(call.body, 'bonLivraison=&dateReception=01%2F12%2F2026');
    await receipt.check(0, 1);
    const result = await receipt.submit();
    assert.deepEqual([result.outcome, result.date, orderOf(mock, '90100').raw.dateReception], ['booked', '2026-12-01', '2026-12-01']);
  });

  it('does not write when another receipt of the PO was booked meanwhile, and says so when Talentia answers an error to the write', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const po = service.orders.find((o) => o.number === '90100');
    const receipt = await service.openReceipt(po);
    await receipt.check(0, 2);
    orderOf(mock, '90100').raw.montantReception = 720;
    await assert.rejects(receipt.submit(), (err) => err.i18n?.key === 'err.receiptChanged');
    assert.equal(requests(mock, 'tableENRDE.action').length, 0);
    // Its page still holds the PO (observed: an open receipt page locks it): opened again, Talentia says it is locked, and
    // the app is told (1.48); once a page of it opens again, told it no longer is.
    const told = [];
    service.onReceiptLock = (e) => told.push([e.po, e.locked]);
    await assert.rejects(service.openReceipt(po), (err) => err.code === 'locked' && err.i18n.key === 'err.receiptLocked');
    assert.deepEqual(told, [['90100', true]]);
    assert.equal(await receipt.close(), true, 'left with Abandonner');
    assert.equal(mock.state.locks.size, 0);
    // An answer of HTTP 500 to the write: what Talentia's list shows tells (here, booked).
    mock.setScenario({ receiptResponse: '500' });
    const again = await service.openReceipt(po);
    assert.deepEqual(told, [['90100', true], ['90100', false]]);
    service.onReceiptLock = null;
    await again.check(0, 2);
    const result = await again.submit();
    assert.deepEqual([result.outcome, Boolean(result.failure || result.response?.error)], ['booked', true]);
    assert.equal(await again.close(), false, 'once Réceptionner is sent, never Abandonner');
    // Nothing booked, and the answer is an error: unknown, never "booked"; the page is left (nothing to drop but the lock).
    mock.setScenario({ receiptResponse: 'fail' });
    const third = await service.openReceipt(po);
    await third.check(0, 1);
    assert.equal((await third.submit()).outcome, 'unknown');
    assert.equal(mock.state.locks.size, 0, 'the PO released');
    assert.equal(service.openReceipts.size, 0);
    assert.equal(requests(mock, 'receptionAnnulation').length, 0);
  });

  it('leaves every receipt page it opens: the fallback read of a PO\'s lines, and all pages still open when PO Boost closes', async (t) => {
    const { mock, service } = await connected(t, { receptionActions: 'receipt', orders: [days(), nearlyDone()] });
    const [a, b] = ['90100', '94726'].map((n) => service.orders.find((o) => o.number === n));
    const { lines } = await service.orderLines(a, { receiptPage: true });
    assert.equal(lines.length, 1);
    assert.deepEqual([mock.state.locks.size, mock.state.receiptAbandons], [0, 1], 'read, then left at once');
    await service.openReceipt(a);
    await service.openReceipt(b);
    assert.equal(mock.state.locks.size, 2);
    await service.releaseReceipts({ keepalive: true });
    assert.deepEqual([mock.state.locks.size, service.openReceipts.size], [0, 0]);
  });

  it('receives in one go once confirmed: nothing opened before, Talentia\'s refusal or another amount books nothing, the PO never left locked', async (t) => {
    const { mock, service } = await connected(t, { orders: [days(), nearlyDone()] });
    const order = service.orders.find((o) => o.number === '90100');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const plan = receiptPlan(order, lines);
    assert.deepEqual([plan.lines.length, plan.lines[0].expectedQuantity, requests(mock, 'FROM_MENU_RECEPTION_PARTIELLE').length], [1, 27, 0], 'the view only');
    const go = (qty, amount, extra = {}) => service.receive(order, { plan, values: new Map([[0, qty]]), amount, ...extra });
    // Talentia refuses more than is still expected: its words, nothing booked, the page left.
    const refused = await go(28, 20160);
    assert.equal(refused.outcome, 'refused');
    assert.match(refused.lines[0].message, /\S/);
    assert.deepEqual([mock.state.locks.size, orderOf(mock, '90100').raw.montantReception], [0, 0]);
    // Talentia computes another amount than the one confirmed: nothing booked.
    const changed = await go(2, 1000);
    assert.deepEqual([changed.outcome, changed.reason, changed.amount], ['changed', 'amount', 1440]);
    // Talentia's lines are not the ones shown (another line, or received by amount): nothing entered.
    const other = { ...plan, lines: [...plan.lines, { ...plan.lines[0], index: 1, id: '999' }] };
    assert.deepEqual(await service.receive(order, { plan: other, values: new Map([[1, 2]]), amount: 1440 }), { outcome: 'changed', reason: 'lines' });
    const byAmount = { ...plan, lines: [{ ...plan.lines[0], byAmount: true }] };
    assert.deepEqual(await service.receive(order, { plan: byAmount, values: new Map([[0, 2]]), amount: 2 }), { outcome: 'changed', reason: 'lines' });
    assert.equal(mock.state.locks.size, 0);
    // Confirmed as shown: booked, and read back on Talentia's list.
    const booked = await go(2, 1440, { date: todayIso() });
    assert.deepEqual([booked.outcome, booked.amount], ['booked', 1440]);
    assert.deepEqual([mock.state.locks.size, service.openReceipts.size, requests(mock, 'receptionAnnulation').length], [0, 0, 0]);
  });

  it('books nothing when the PO was received since the list the receipt was planned on: the same receipt confirmed twice is booked once', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const order = service.orders.find((o) => o.number === '90100');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const plan = receiptPlan(order, lines);
    const go = () => service.receive(order, { plan, values: new Map([[0, 4]]), amount: 2880, date: todayIso() });
    assert.equal((await go()).outcome, 'booked');
    // The same stale list and plan (another tab, or the dialog left open): Talentia's list says it was received since.
    const again = await go();
    assert.deepEqual(again, { outcome: 'changed', reason: 'received', before: 2880, last: todayIso(), by: 'jdoe' });
    assert.equal(requests(mock, 'tableENRDE.action').length, 1, 'one write');
    assert.equal(orderOf(mock, '90100').raw.montantReception, 2880);
    assert.deepEqual([mock.state.locks.size, service.openReceipts.size], [0, 0], 'its page left');
    // Read again, then that receipt cancelled in Talentia (Réception Annulation): the plan is stale too.
    await service.refreshOrders();
    const fresh = service.orders.find((o) => o.number === '90100');
    assert.equal(fresh.received, 2880);
    orderOf(mock, '90100').raw.montantReception = 0;
    assert.deepEqual(await service.receive(fresh, { plan, values: new Map([[0, 1]]), amount: 720 }), { outcome: 'changed', reason: 'received', before: 0, last: todayIso(), by: 'jdoe' });
    assert.equal(requests(mock, 'tableENRDE.action').length, 1);
  });

  it('enters nothing while another receipt of the PO is not confirmed, whoever asks, unless it is the one the user was shown (1.98)', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const order = service.orders.find((o) => o.number === '90100');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const asked = [];
    const other = { id: 'r-other', po: '90100', amount: 720, date: todayIso(), outcome: 'unknown' };
    let pending = async (company, id) => { asked.push([company, id]); return other; };
    const journal = { start: async () => {}, finish: async () => {}, pending: (...a) => pending(...a) };
    const options = { plan: receiptPlan(order, lines), values: new Map([[0, 1]]), amount: 720, date: todayIso(), journal };
    for (const call of ['receive', 'receiveFinal']) assert.deepEqual(await service[call](order, options), { outcome: 'changed', reason: 'pending', pending: other });
    assert.deepEqual(asked[0], [order.company, order.id]);
    assert.equal((await service.receiveAll(order, { expected: { ordered: 19440, received: 0, left: 19440 }, date: todayIso(), journal })).outcome, 'pending');
    pending = async () => { throw new Error('storage unavailable'); };
    await assert.rejects(service.receive(order, options), /storage unavailable/);
    assert.equal(requests(mock, 'tableENRDE.action').length + requests(mock, 'enrdeReceptionTotale').length, 0, 'nothing sent');
    pending = async () => other;
    assert.equal((await service.receive(order, { ...options, seen: 'r-other' })).outcome, 'booked');
  });

  it('refuses a partial receipt dated after today or before the PO, before opening anything (1.98)', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const order = service.orders.find((o) => o.number === '90100');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const options = { plan: receiptPlan(order, lines), values: new Map([[0, 1]]), amount: 720 };
    const before = mock.state.requests.length;
    for (const [date, key] of [['2099-01-01', 'err.totalDate.future'], ['2001-01-01', 'err.totalDate.beforePo']]) {
      await assert.rejects(service.receive(order, { ...options, date }), (err) => err.code === 'date' && err.i18n.key === key, date);
    }
    assert.equal(mock.state.requests.length, before);
  });

  it('tells what Talentia did when the record of the receipt cannot be completed (1.98)', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const order = service.orders.find((o) => o.number === '90100');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const journal = { start: async () => {}, finish: async () => { throw new Error('storage full'); } };
    const result = await service.receive(order, { plan: receiptPlan(order, lines), values: new Map([[0, 1]]), amount: 720, date: todayIso(), journal });
    assert.deepEqual([result.outcome, result.after], ['booked', 720]);
    assert.deepEqual([mock.state.locks.size, service.openReceipts.size], [0, 0], 'its page left');
    // A record that cannot be started still stops everything.
    const strict = { start: async () => { throw new Error('storage full'); }, finish: async () => {} };
    await service.refreshOrders();
    const fresh = service.orders.find((o) => o.number === '90100');
    await assert.rejects(service.receive(fresh, { plan: receiptPlan(fresh, (await service.orderLines(fresh, { receiptPage: true })).lines), values: new Map([[0, 1]]), amount: 720, date: todayIso(), journal: strict }));
    assert.equal(requests(mock, 'tableENRDE.action').length, 1);
  });

  it('follows only the exact "Réception Annulation" action of the row', () => {
    const at = (url) => cancelActionPath({ url }, { id: '90000100', sid: '0.1' });
    const base = '/engagement/enggestion/engagement/enggestion/engEngagementLigne';
    assert.equal(at(`${base}/receptionAnnulation.action?id=90000100&sessionId=0.1&push=true`), cancelPath('90000100', '0.1'));
    for (const url of [
      `${base}/receptionAnnulation.action?id=1&sessionId=0.1&push=true`,
      `${base}/receptionAnnulation.action?id=90000100&sessionId=0.2&push=true`,
      `${base}/receptionAnnulation.action?id=90000100&sessionId=0.1`,
      `${base}/receptionAnnulation.action?id=90000100&sessionId=0.1&push=true&all=true`,
      `${base}/initSaisie.action?id=90000100&sessionId=0.1&FROM_MENU_RECEPTION_PARTIELLE=true`,
      `https://elsewhere.example${base}/receptionAnnulation.action?id=90000100&sessionId=0.1&push=true`,
    ]) assert.equal(at(url), null, url);
  });

  it('cancels the latest receipt only, once confirmed and still the one shown; again, the one before it; journaled before and after', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const journal = [];
    const record = { start: (e) => journal.push(e), finish: (e) => journal.push(e) };
    const book = async (qty) => {
      await service.refreshOrders();
      const order = service.orders.find((o) => o.number === '90100');
      const { lines } = await service.orderLines(order, { receiptPage: true });
      return service.receive(order, { plan: receiptPlan(order, lines), values: new Map([[0, qty]]), amount: qty * 720 });
    };
    assert.equal((await book(5)).outcome, 'booked');
    assert.equal((await book(1)).outcome, 'booked');
    await service.refreshOrders();
    const shownOf = (o) => ({ day: o.raw.dateReception, by: o.raw.receptionBy, total: o.received });
    let order = service.orders.find((o) => o.number === '90100');
    assert.deepEqual(shownOf(order), { day: todayIso(), by: 'jdoe', total: 4320 });
    // Received meanwhile (the list read again says more): nothing cancelled.
    await assert.rejects(service.cancelReceipt(order, { shown: { ...shownOf(order), total: 3600 }, journal: record }), (err) => err.code === 'changed' && err.i18n.key === 'err.cancelChanged');
    assert.equal(requests(mock, 'receptionAnnulation').length, 0);
    assert.equal(journal.length, 0, 'nothing written, nothing recorded');
    // The latest only: the day received before it stays. Read again in the window that asked for it (1.64.1); its amount
    // checked on Talentia's history, in a window of its own (1.64.4).
    const windows = requests(mock, 'dashboardFunction.action').length;
    const first = await service.cancelReceipt(order, { shown: shownOf(order), target: { day: todayIso(), by: 'jdoe', amount: 720, entryId: 'x' }, journal: record });
    assert.equal(requests(mock, 'dashboardFunction.action').length - windows, 2);
    assert.deepEqual([first.outcome, first.before, first.after, first.amount, first.last], ['cancelled', 4320, 3600, 720, { day: todayIso(), by: 'jdoe' }]);
    assert.deepEqual(journal.map((e) => [e.kind, e.outcome, e.target.amount]), [['cancel', 'sending', 720], ['cancel', 'cancelled', 720]]);
    assert.equal(requests(mock, 'receptionAnnulation').length, 1);
    const write = requests(mock, 'receptionAnnulation')[0];
    assert.equal(write.method, 'GET');
    // Again: the receipt before it.
    await service.refreshOrders();
    order = service.orders.find((o) => o.number === '90100');
    const second = await service.cancelReceipt(order, { shown: shownOf(order), journal: record });
    assert.deepEqual([second.outcome, second.after, second.amount, second.last], ['cancelled', 0, 3600, null]);
    // Nothing received any more: Talentia no longer offers it.
    await service.refreshOrders();
    order = service.orders.find((o) => o.number === '90100');
    await assert.rejects(service.cancelReceipt(order, { shown: { day: '', by: '', total: 0 } }), (err) => err.i18n?.key === 'err.cancelNotOffered');
    assert.equal(requests(mock, 'receptionAnnulation').length, 2);
  });

  it('says when Talentia did not cancel, or could not be asked: never "cancelled" without the list saying so', async (t) => {
    const { mock, service } = await connected(t, { orders: [days({ montantReception: 3600, dateReception: '2026-11-27', receptionBy: 'adam' })] });
    const order = service.orders.find((o) => o.number === '90100');
    const shown = { day: '2026-11-27', by: 'adam', total: 3600 };
    mock.setScenario({ receiptCancel: 'ignore' });
    assert.equal((await service.cancelReceipt(order, { shown })).outcome, 'notCancelled');
    // Its request failed, nothing changed yet: Talentia may still do it, never said not done (1.64.4).
    mock.setScenario({ receiptCancel: 'fail' });
    const failed = await service.cancelReceipt(order, { shown });
    assert.deepEqual([failed.outcome, Boolean(failed.failure)], ['unknown', true]);
    mock.setScenario({ receiptCancel: null });
    const done = await service.cancelReceipt(order, { shown });
    assert.deepEqual([done.outcome, done.amount, done.after, done.last], ['cancelled', 3600, 0, null], 'someone else\'s receipt, cancelled as Talentia does');
  });

  it('cancels only the receipt confirmed: read again just before, a redirect never followed, cancelled only when its amount was taken back (1.64.4)', async (t) => {
    const { mock, service } = await connected(t, { orders: [days({ montantReception: 3600, dateReception: '2026-11-27', receptionBy: 'adam',
      receipts: [{ amount: 2880, date: '2026-11-20', by: 'adam' }, { amount: 720, date: '2026-11-27', by: 'adam' }] })] });
    const order = service.orders.find((o) => o.number === '90100');
    const po = orderOf(mock, '90100');
    const shown = { day: '2026-11-27', by: 'adam', total: 3600 };
    const target = { day: '2026-11-27', by: 'adam', amount: 720 };
    const journal = [];
    const record = { start: async (e) => journal.push({ ...e }), finish: async (e) => journal.push({ ...e }) };
    const cancels = () => requests(mock, 'receptionAnnulation').length;
    // Not the amount Talentia's history gives its latest receipt: nothing sent.
    await assert.rejects(service.cancelReceipt(order, { shown, target: { ...target, amount: 2880 }, journal: record }), (err) => err.code === 'changed');
    // Its amount not known, and Talentia's history not read: nothing sent either.
    mock.setScenario({ revision: 'fail' });
    await assert.rejects(service.cancelReceipt(order, { shown, journal: record }), (err) => err.code === 'amount' && err.i18n.key === 'err.cancelAmount');
    mock.setScenario({ revision: null });
    // Received again once the checks were made, before the request: read once more just before, nothing sent.
    const realPath = EngdeSession.prototype.cancelReceiptPath;
    t.after(() => { EngdeSession.prototype.cancelReceiptPath = realPath; });
    EngdeSession.prototype.cancelReceiptPath = async function (row) {
      EngdeSession.prototype.cancelReceiptPath = realPath;
      const path = await realPath.call(this, row);
      po.receiptStack.push({ amount: 1440, date: '2026-11-27', by: 'kmiller', lines: [] });
      Object.assign(po.raw, { montantReception: 5040, receptionBy: 'kmiller' });
      return path;
    };
    await assert.rejects(service.cancelReceipt(order, { shown, target, journal: record }), (err) => err.code === 'changed');
    assert.deepEqual([cancels(), journal.length], [0, 0], 'nothing sent, nothing recorded');
    po.receiptStack.pop();
    Object.assign(po.raw, { montantReception: 3600, receptionBy: 'adam' });
    // The total down by another amount than the receipt's (here, another receipt changed with it): not known.
    const realCancel = EngdeSession.prototype.cancelReceipt;
    t.after(() => { EngdeSession.prototype.cancelReceipt = realCancel; });
    const once = (fn) => {
      EngdeSession.prototype.cancelReceipt = async function (path) {
        EngdeSession.prototype.cancelReceipt = realCancel;
        return fn.call(this, path);
      };
    };
    once(async function (path) {
      const answer = await realCancel.call(this, path);
      po.raw.montantReception -= 100;
      return answer;
    });
    const other = await service.cancelReceipt(order, { shown, target, journal: record });
    assert.deepEqual([other.outcome, other.after, journal.at(-1).outcome, journal.at(-1).target.amount], ['unknown', 2780, 'unknown', 720]);
    // Its answer lost once Talentia cancelled it: the receipt's amount taken back, cancelled.
    po.receiptStack.push({ amount: 720, date: '2026-11-27', by: 'adam', lines: [] });
    Object.assign(po.raw, { montantReception: 3600, dateReception: '2026-11-27', receptionBy: 'adam' });
    once(async function (path) {
      await realCancel.call(this, path);
      throw new TalentiaError(ErrorKind.TIMEOUT, 'no answer');
    });
    const lost = await service.cancelReceipt(order, { shown, target, journal: record });
    assert.deepEqual([lost.outcome, lost.amount, lost.after, Boolean(lost.failure)], ['cancelled', 720, 2880, true]);
    // No answer and nothing changed yet: Talentia may still do it; not known, kept unconfirmed, never "not cancelled".
    once(async () => { throw new TalentiaError(ErrorKind.TIMEOUT, 'no answer'); });
    const shownNow = { day: '2026-11-20', by: 'adam', total: 2880 };
    const silent = await service.cancelReceipt(order, { shown: shownNow, journal: record });
    assert.deepEqual([silent.outcome, silent.after, journal.at(-1).outcome, journal.at(-1).target.amount], ['unknown', 2880, 'unknown', 2880], 'its amount from Talentia\'s history, kept');
    // Answered with a redirect: never followed (a GET that writes), the outcome not known.
    const redirecting = new TalentiaService({
      baseUrl: mock.url,
      fetchImpl: (url, init) => (String(url).includes('receptionAnnulation')
        ? Promise.resolve(new Response(null, { status: 302, headers: { location: `${mock.url}/talentiafinance/dashboard.jsp` } }))
        : fetch(url, init)),
    });
    await redirecting.connect();
    await redirecting.receptionLoad;
    const before = mock.state.receiptCancels || 0;
    const redirected = await redirecting.cancelReceipt(redirecting.orders.find((o) => o.number === '90100'), { shown: shownNow, target: { day: '2026-11-20', by: 'adam', amount: 2880 } });
    assert.deepEqual([redirected.outcome, redirected.failure?.i18n?.key, mock.state.receiptCancels || 0], ['unknown', 'err.redirectedWrite', before]);
  });

  it('never follows a redirect for a GET that changes Talentia: a receipt cancelled or left, a note deleted (1.64.4)', async () => {
    const seen = [];
    const http = { request: async (path, opts) => { seen.push([opts.label, opts.redirect, opts.write]); return { status: 200, text: '', url: '' }; } };
    const session = new EngdeSession({ http }, { sid: '3.1', csrf: 'x' }, 'ENRDE');
    await session.cancelReceipt('/talentiafinance/x');
    await session.abandonReceipt();
    await session.deleteText('7');
    assert.deepEqual(seen, [['cancel receipt', 'refuse', true], ['abandon receipt', 'refuse', true], ['delete PO text', 'refuse', true]]);
  });

  it('sends no cancellation Talentia would refuse: more of the PO invoiced than would stay received (its amount known); else Talentia says it', async (t) => {
    // As observed (2026-12-01): 22 500 invoiced, 33 375 received, the latest 11 250 matched to no invoice.
    const { mock, service } = await connected(t, { orders: [days({
      montantEngage: 45000, montantReception: 33375, montantFacture: 22500, dateReception: '2026-11-30', receptionBy: 'jdoe',
      receipts: [{ amount: 22125, date: '2026-10-30', by: 'adam' }, { amount: 11250, date: '2026-11-30', by: 'jdoe' }],
      invoices: [{ number: '0000999008', date: '2026-10-31', amount: 22500, receipt: 1 }],
    })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '90100');
    const journal = [];
    const record = { start: async (e) => journal.push({ ...e }), finish: async (e) => journal.push({ ...e }) };
    const shown = { day: '2026-11-30', by: 'jdoe', total: 33375 };
    await assert.rejects(service.cancelReceipt(order, { shown, target: { day: '2026-11-30', by: 'jdoe', amount: 11250 }, journal: record }),
      (err) => err.code === 'invoiced' && err.i18n.key === 'err.cancelInvoiced');
    assert.deepEqual([requests(mock, 'receptionAnnulation').length, journal.length], [0, 0], 'nothing sent, nothing recorded');
    // Its amount not known: sent, Talentia refuses, says why; nothing changed.
    const refused = await service.cancelReceipt(order, { shown, journal: record });
    assert.deepEqual([refused.outcome, refused.message, refused.after], ['refused', 'Annulation impossible, dernière réception facturée', 33375]);
    assert.equal(requests(mock, 'receptionAnnulation').length, 1);
  });

  it('receives a PO by amount (licences, fixed price): its own Talentia callback, the amount checked and booked, the journal keeping it', async (t) => {
    // As observed (2026-11-28): two lines of quantity 0, part of the first received before.
    // As observed: a first line received in full (not on the receipt page), then two of quantity 0.
    const licences = approved({ numeroEngagement: '91548', montantEngage: 295000, montantReception: 145000, lines: [
      { libelle: 'Licences - 2026', quantite: 0, prixUnitaire: 0, montantHT: 120000, montantReceptionne: 120000 },
      { libelle: 'Licences - 2027', quantite: 0, prixUnitaire: 0, montantHT: 150000, montantReceptionne: 25000 },
      { libelle: 'Licences - 2028', quantite: 0, prixUnitaire: 0, montantHT: 25000 },
    ] });
    const { mock, service } = await connected(t, { orders: [licences] });
    const order = service.orders.find((o) => o.number === '91548');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const plan = receiptPlan(order, lines);
    assert.deepEqual(plan.lines.map((l) => [l.byAmount, l.expectedAmount, l.open]), [[true, 0, false], [true, 125000, true], [true, 25000, true]]);
    // Talentia refuses more than is still expected on the line; nothing booked. Lines are named as shown.
    const over = await service.receive(order, { plan, values: new Map([[2, 50000]]), amount: 50000 });
    assert.deepEqual([over.outcome, over.lines[0].index], ['refused', 2]);
    const calls = mock.state.requests.filter((r) => r.path.includes('ligneEng/updates')).map((r) => JSON.parse(r.body));
    const change = calls.at(-1).operations[0].params;
    assert.deepEqual([change.__ajaxUrl, change.__fieldName, change.montantRecuValue, 'quantiteRecuValue' in change],
      ['engagement/enggestion/engEngagementLigne/onMontantReceptionChanged.jsp', 'montantRecu', 50000, false]);
    assert.equal(calls.at(-1).operations[1].params.montantRecu, '50\u00a0000,00', 'French-formatted, as captured');
    const journal = [];
    const booked = await service.receive(order, { plan, values: new Map([[1, 10000], [2, 20000]]), amount: 30000, journal: { start: (e) => journal.push(e), finish: (e) => journal.push(e) } });
    assert.deepEqual([booked.outcome, booked.amount], ['booked', 30000]);
    assert.equal(orderOf(mock, '91548').raw.montantReception, 175000);
    assert.deepEqual(journal[0].lines, [{ n: 1, a: 10000 }, { n: 2, a: 20000 }], 'amounts kept as such, by the line shown, for "Same as last time"');
    assert.deepEqual([mock.state.locks.size, requests(mock, 'receptionAnnulation').length], [0, 0]);
  });

  it('tries again a receipt page it could not leave while Talentia\'s session is the same; only says those of a closed tab, or past a sign-out', async (t) => {
    const { mock, service } = await connected(t, { orders: [days(), nearlyDone()] });
    const m = new Map();
    const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
    service.receiptLedger = createReceiptLedger({ storage, owner: 'this', held: async () => [] });
    service.sessionMark = async () => 'a'.repeat(32);
    const po = (n) => service.orders.find((o) => o.number === n);
    const failOnce = (receipt) => {
      const real = receipt.session.abandonReceipt.bind(receipt.session);
      receipt.session.abandonReceipt = async () => {
        receipt.session.abandonReceipt = real;
        throw new TalentiaError(ErrorKind.NETWORK, 'offline');
      };
    };
    // Abandonner fails (the network): recorded still, and left on the next try, in its own window.
    const a = await service.openReceipt(po('90100'));
    assert.deepEqual(await service.recoverReceipts(), { left: [], stuck: [] }, 'a receipt being entered is never touched');
    failOnce(a);
    assert.equal(await a.close(), false);
    assert.equal(mock.state.locks.size, 1);
    assert.deepEqual(await service.recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.equal(mock.state.locks.size, 0);
    // Past a sign-out (a new session may reuse the window's number): said, nothing sent.
    const b = await service.openReceipt(po('94726'));
    failOnce(b);
    await b.close();
    service.setState({ status: 'expired' });
    service.setState({ status: 'connected' });
    const abandons = mock.state.receiptAbandons;
    assert.deepEqual(await service.recoverReceipts(), { left: [], stuck: ['94726'] });
    assert.equal(mock.state.receiptAbandons, abandons, 'nothing sent to a window that may be another session\'s');
    assert.equal(mock.state.locks.size, 1, 'a lock outlives its session');
    // A closed tab's receipt (a crash), session unknown: only said, by the next page.
    mock.state.locks.clear();
    const dead = new TalentiaService({ baseUrl: mock.url });
    dead.receiptLedger = createReceiptLedger({ storage, owner: 'dead', held: async () => [] });
    await dead.connect();
    await dead.receptionLoad;
    await dead.openReceipt(dead.orders.find((o) => o.number === '90100'));
    const before = mock.state.receiptAbandons;
    assert.deepEqual(await service.recoverReceipts(), { left: [], stuck: ['90100'] });
    assert.equal(mock.state.receiptAbandons, before);
    assert.equal(m.size, 0, 'each said once, then forgotten');
  });

  it('leaves at the next start a receipt page a closed tab left open, only when the digest of Finance\'s session cookies says the session is the same', async (t) => {
    const { mock, service } = await connected(t, { orders: [days(), nearlyDone()] });
    const m = new Map();
    const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
    let current = 'a'.repeat(32);
    const page = async (owner) => {
      const s = new TalentiaService({ baseUrl: mock.url });
      s.receiptLedger = createReceiptLedger({ storage, owner, held: async () => [] });
      s.sessionMark = async () => current;
      await s.connect();
      await s.receptionLoad;
      return s;
    };
    const dead = await page('dead');
    await dead.openReceipt(dead.orders.find((o) => o.number === '90100'));
    assert.equal(JSON.parse(m.get('po-boost.openReceipts'))[0].mark, current, 'the digest, kept with it');
    const next = await page('next');
    assert.deepEqual(await next.recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.equal(mock.state.locks.size, 0, 'left in its own window: the same session');
    // Another sign-in since (another digest): nothing sent to a window that may be someone's now.
    const dead2 = await page('dead2');
    await dead2.openReceipt(dead2.orders.find((o) => o.number === '94726'));
    current = 'b'.repeat(32);
    const later = await page('later');
    const abandons = mock.state.receiptAbandons;
    assert.deepEqual(await later.recoverReceipts(), { left: [], stuck: ['94726'] });
    assert.equal(mock.state.receiptAbandons, abandons);
    assert.equal(m.size, 0);
    service.receiptLedger = null;
  });

  it('says what Talentia showed instead of the receipt page: its message and where it was, or the other window its form belongs to', async (t) => {
    const notes = [];
    const { mock, service } = await connected(t, { orders: [days()], receiptPage: 'list' });
    service.logFn = (e) => { if (e.page) notes.push(e); };
    const po = service.orders.find((o) => o.number === '90100');
    const listed = await service.openReceipt(po).then(() => null, (e) => e);
    assert.equal(listed.i18n.key, 'err.receiptPage');
    assert.deepEqual(listed.i18n.list.map((i) => i.key), ['err.receiptPage', 'err.receiptPage.shown', 'err.receiptPage.said']);
    assert.match(listed.i18n.list[1].params.trail, /ENGDE - Gestion des engagements › Recherche/);
    assert.equal(listed.i18n.list[2].params.text, 'Cet engagement est en cours de modification par un autre utilisateur.');
    assert.equal(listed.receiptPage.why, 'noForm');
    assert.ok(!JSON.stringify(listed.receiptPage).includes(mock.state.sessions.values().next().value?.csrf || 'no-token'), 'never the token');
    mock.setScenario({ receiptPage: 'otherWindow' });
    const other = await service.openReceipt(po).then(() => null, (e) => e);
    assert.deepEqual(other.i18n.list.map((i) => i.key), ['err.receiptPage', 'err.receiptPage.otherWindow', 'err.receiptPage.shown']);
    const { seen, sid } = other.i18n.list[1].params;
    assert.notEqual(seen.split('.')[0], sid.split('.')[0]);
    assert.equal(other.receiptPage.why, 'otherSession');
    // Noted for the diagnostics report: how the page differed, never Talentia's words nor a session id.
    assert.deepEqual(notes.map((n) => [n.label, n.page.why, n.page.session, n.page.alerts]), [['receipt page refused', 'noForm', 'same', 1], ['receipt page refused', 'otherSession', 'otherWindow', 0]]);
    assert.ok(!JSON.stringify(notes).includes('modification') && !JSON.stringify(notes).includes(seen));
    assert.equal(requests(mock, 'tableENRDE').length + requests(mock, 'ligneEng/updates').length, 0, 'nothing written');
  });

  it('opens a receipt only for a PO still to receive, and only through the action Talentia offers', async (t) => {
    const { service } = await connected(t, { orders: [days()] });
    const err = await service.openReceipt({ number: '12345', company: '999001' }).catch((e) => e);
    assert.equal(err.i18n?.key, 'err.receiptNotListed');
    // The same number, another PO (its id known): not that one (1.64.1).
    const po = service.orders.find((o) => o.number === '90100');
    assert.equal((await service.openReceipt({ ...po, id: '1' }).catch((e) => e)).i18n?.key, 'err.receiptNotListed');
  });

  it('leaves a receipt form Talentia answered instead of the PO\'s receipt page, which may lock the PO: never left locked (1.64.1)', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()], receiptPage: 'otherWindow' });
    const m = new Map();
    const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
    service.receiptLedger = createReceiptLedger({ storage, owner: 'this', held: async () => [] });
    service.sessionMark = async () => 'a'.repeat(32);
    const po = service.orders.find((o) => o.number === '90100');
    const err = await service.openReceipt(po).catch((e) => e);
    assert.deepEqual([err.receiptPage.why, err.receiptLeft], ['otherSession', true]);
    assert.deepEqual([mock.state.locks.size, mock.state.receiptAbandons, m.size], [0, 1, 0], 'left in its own window at once');
    // Its Abandonner failing: recorded as a page left open, and left on the next try.
    const real = EngdeSession.prototype.abandonReceipt;
    t.after(() => { EngdeSession.prototype.abandonReceipt = real; });
    EngdeSession.prototype.abandonReceipt = async function () {
      EngdeSession.prototype.abandonReceipt = real;
      throw new TalentiaError(ErrorKind.NETWORK, 'offline');
    };
    const again = await service.openReceipt(po).catch((e) => e);
    assert.deepEqual([again.receiptPage.why, again.receiptLeft, mock.state.locks.size], ['otherSession', false, 1]);
    assert.deepEqual(JSON.parse(m.get('po-boost.openReceipts')).map((e) => e.po), ['90100']);
    assert.deepEqual(await service.recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.deepEqual([mock.state.locks.size, m.size], [0, 0]);
    // A PO locked by someone else's page (Talentia's list and its words): nothing to leave.
    mock.setScenario({ receiptPage: 'ok' });
    const theirs = await service.openReceipt(po);
    const abandons = mock.state.receiptAbandons;
    assert.equal((await service.openReceipt(po).catch((e) => e)).code, 'locked');
    assert.equal(mock.state.receiptAbandons, abandons);
    await theirs.close();
  });

  it('leaves a receipt page Talentia answered as an error, or whose answer never came, before saying so: never left locked (1.64.4)', async (t) => {
    let fault = null;
    const { mock } = await connected(t, { orders: [days()] });
    const faulty = new TalentiaService({
      baseUrl: mock.url,
      fetchImpl: async (url, init) => {
        const res = await fetch(url, init);
        if (!String(url).includes('FROM_MENU_RECEPTION_PARTIELLE') || !fault) return res;
        const how = fault;
        fault = null;
        if (how === 'lost') throw new TypeError('fetch failed');
        return new Response(await res.text(), { status: 500, headers: { 'content-type': 'text/html' } });
      },
    });
    await faulty.connect();
    await faulty.receptionLoad;
    const po = faulty.orders.find((o) => o.number === '90100');
    // The receipt page with HTTP 500: left at once, then opened again from a new window (an old page's refusal).
    fault = '500';
    const receipt = await faulty.openReceipt(po);
    assert.deepEqual([mock.state.receiptAbandons, mock.state.locks.size], [1, 1], 'the first page left, the second open');
    await receipt.close();
    // Its answer lost (the page opened all the same): left, and said.
    fault = 'lost';
    const err = await faulty.openReceipt(po).catch((e) => e);
    assert.deepEqual([err.kind, err.receiptLeft, mock.state.locks.size], [ErrorKind.NETWORK, true, 0]);
  });

  it('takes a PO no longer to receive for received in full only when Talentia lists it so, this receipt its latest (1.64.4)', async (t) => {
    const { mock, service } = await connected(t, { orders: [nearlyDone()] });
    const order = service.orders.find((o) => o.number === '94726');
    const { lines } = await service.orderLines(order, { receiptPage: true });
    const plan = receiptPlan(order, lines);
    const po = orderOf(mock, '94726');
    const realSubmit = EngdeSession.prototype.submitReceipt;
    t.after(() => { EngdeSession.prototype.submitReceipt = realSubmit; });
    const meanwhile = (fn) => {
      EngdeSession.prototype.submitReceipt = async function (request) {
        EngdeSession.prototype.submitReceipt = realSubmit;
        try {
          return await realSubmit.call(this, request);
        } finally {
          fn();
        }
      };
    };
    const go = () => service.receive(order, { plan, values: new Map([[0, 3]]), amount: 3000, date: todayIso() });
    // Nothing booked (Talentia's error), and the PO closed by finance meanwhile: not to receive, not received in full.
    mock.setScenario({ receiptResponse: 'fail' });
    meanwhile(() => { po.raw.isSolde = 'true'; });
    const closed = await go();
    assert.deepEqual([closed.outcome, po.raw.montantReception, mock.state.locks.size], ['unknown', 94000, 0]);
    // Nothing booked, the rest received by a colleague meanwhile: received in full, not by this receipt.
    po.raw.isSolde = 'false';
    meanwhile(() => Object.assign(po.raw, { montantReception: 97000, statusEngagement: '3', receptionBy: 'adam', dateReception: todayIso() }));
    const theirs = await go();
    assert.deepEqual([theirs.outcome, theirs.after, theirs.by], ['unknown', 97000, 'adam']);
    // Booked: Talentia lists it with its POs received in full, this receipt its latest.
    Object.assign(po.raw, { montantReception: 94000, statusEngagement: '2', receptionBy: '' });
    mock.setScenario({ receiptResponse: '200' });
    const left = await go();
    assert.deepEqual([left.outcome, left.after, left.by], ['left', 97000, 'jdoe']);
  });

  it('never takes a list answer without its total for a complete empty list (1.64.4)', async () => {
    let text;
    const http = { request: async () => ({ status: 200, text, url: '' }) };
    const session = new EngdeSession({ http }, { sid: '3.1', csrf: 'x' }, 'ENRDE');
    for (const answer of ['{}', '{"data":{"fields":[],"rows":[]}}', '{"total":null}', '{"total":"","data":{"rows":[]}}', '{"total":2,"data":{}}']) {
      text = answer;
      await assert.rejects(session.listAllOrders(), (err) => err.kind === ErrorKind.PROTOCOL && err.i18n.key === 'err.unexpected', answer);
    }
    text = '{"total":0,"additionalData":[],"aggregates":{},"data":{"fields":[],"rows":[]}}';
    const empty = await session.listAllOrders();
    assert.deepEqual([empty.orders, empty.total, empty.complete], [[], 0, true]);
  });

  it('replays Abandonner only where the session digest taken before the page was asked for is the current one (1.64.4)', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()], receiptPage: 'otherWindow' });
    const m = new Map();
    const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
    service.receiptLedger = createReceiptLedger({ storage, owner: 'this', held: async () => [] });
    let current = 'a'.repeat(32);
    service.sessionMark = async () => current;
    const po = service.orders.find((o) => o.number === '90100');
    const real = EngdeSession.prototype.abandonReceipt;
    t.after(() => { EngdeSession.prototype.abandonReceipt = real; });
    const failing = (then = () => {}) => {
      EngdeSession.prototype.abandonReceipt = async function () {
        EngdeSession.prototype.abandonReceipt = real;
        then();
        throw new TalentiaError(ErrorKind.NETWORK, 'offline');
      };
    };
    const recorded = () => JSON.parse(m.get('po-boost.openReceipts') || '[]').map((e) => e.mark);
    // Its Abandonner fails as a new sign-in happens: recorded with the digest from before, never replayed there.
    failing(() => { current = 'b'.repeat(32); });
    assert.equal((await service.openReceipt(po).catch((e) => e)).receiptLeft, false);
    assert.deepEqual(recorded(), ['a'.repeat(32)]);
    let abandons = mock.state.receiptAbandons;
    assert.deepEqual(await service.recoverReceipts(), { left: [], stuck: ['90100'] });
    assert.equal(mock.state.receiptAbandons, abandons, 'nothing sent to a window that may be a later session\'s');
    // No digest when it was asked for: never shown to be this session's, said.
    mock.state.locks.clear();
    current = null;
    failing(() => { current = 'c'.repeat(32); });
    await service.openReceipt(po).catch(() => null);
    assert.deepEqual(recorded(), [null]);
    abandons = mock.state.receiptAbandons;
    assert.deepEqual(await service.recoverReceipts(), { left: [], stuck: ['90100'] });
    assert.equal(mock.state.receiptAbandons, abandons);
    // The current digest not readable for now: kept, then left once it is shown to be the same.
    mock.state.locks.clear();
    failing();
    await service.openReceipt(po).catch(() => null);
    current = null;
    assert.deepEqual(await service.recoverReceipts(), { left: [], stuck: [] });
    assert.deepEqual(recorded(), ['c'.repeat(32)]);
    current = 'c'.repeat(32);
    assert.deepEqual(await service.recoverReceipts(), { left: ['90100'], stuck: [] });
    assert.deepEqual([mock.state.locks.size, m.size], [0, 0]);
  });

  it('takes Talentia\'s answer for a line only from that line\'s row, and its amount as Talentia rounds it (1.64.1)', async (t) => {
    const { service } = await connected(t, { orders: [days()] });
    const receipt = await service.openReceipt(service.orders.find((o) => o.number === '90100'));
    t.after(() => receipt.close());
    const real = receipt.session.lineUpdates.bind(receipt.session);
    for (const [why, change] of [['another place', (u) => ({ ...u, rowIndex: 3 })], ['another line', (u) => ({ ...u, row: u.row && { ...u.row, idTemp: '1' } })]]) {
      receipt.session.lineUpdates = async (...args) => (await real(...args)).map(change);
      const line = await receipt.check(0, 2);
      assert.deepEqual([line.status, line.error?.i18n?.key], ['failed', 'err.receiptLine'], why);
    }
    receipt.session.lineUpdates = real;
    assert.equal((await receipt.check(0, 2)).status, null);
    // 0.5 × 300.03 = 150.015: 150.02, half-up on the exact product, as Talentia computes it.
    const line = { byAmount: false, unitPrice: 300.03, row: {} };
    Receipt.prototype.take.call(receipt, line, { montantReceptionne: 150.02, tsweRowInfo: { status: null, accesses: { quantiteRecu: true } } }, 0.5);
    assert.deepEqual([line.status, line.received], [null, 150.02]);
  });
});

describe('a PO\'s history ("Révision", observed 2026-11-30): its receipts and the invoices matched to them', () => {
  it('follows only the exact "Révision" action of the row, and only an invoice\'s own "Pièces jointes"', () => {
    const rev = (url) => revisionActionPath({ url }, { id: '90000122', sid: '0.1' });
    const e = '/engagement/enggestion/engagement/enggestion';
    assert.equal(rev(`${e}/engEngagementEntete/revision.action?id=90000122&sessionId=0.1&push=true`), revisionPath('90000122', '0.1'));
    for (const url of [`${e}/engEngagementEntete/revision.action?id=1&sessionId=0.1&push=true`, `${e}/engEngagementEntete/revision.action?id=90000122&sessionId=0.2&push=true`,
      `${e}/engEngagementEntete/revision.action?id=90000122&sessionId=0.1`, `${e}/engEngagementLigne/receptionAnnulation.action?id=90000122&sessionId=0.1&push=true`,
      `https://evil.example${e}/engEngagementEntete/revision.action?id=90000122&sessionId=0.1&push=true`]) assert.equal(rev(url), null, url);
    const pj = (url) => pieceAttachmentsActionPath({ url }, { piece: '670108', sid: '0.1' });
    const g = '/generale/gene/generale/gene/visualisationPiece';
    assert.equal(pj(`${g}/piecesJointes.action?entityName=PieceComptable&id=670108&sessionId=0.1&TEMP_ATTACHMENT=false&push=true`), pieceAttachmentsPath('670108', '0.1'));
    for (const url of [`${g}/piecesJointes.action?entityName=PieceComptable&id=670109&sessionId=0.1&TEMP_ATTACHMENT=false&push=true`,
      `${g}/piecesJointes.action?entityName=EngEngagementEntete&id=670108&sessionId=0.1&TEMP_ATTACHMENT=false&push=true`,
      `${g}/textes.action?entityName=PieceComptable&id=670108&sessionId=0.1&TEMP_ATTACHMENT=false&push=true`,
      '/manageAttachment.action?action=deleteAttachment&id=69603&sessionId=0.1&push=true']) assert.equal(pj(url), null, url);
  });

  it('reads each receipt Talentia keeps with its invoices, then an invoice\'s capture-service link when asked; a cancelled receipt is gone', async (t) => {
    const { mock, service } = await connected(t, { orders: [days({
      montantReception: 4320, montantFacture: 3600, dateReception: '2026-11-27', receptionBy: 'adam',
      receipts: [{ amount: 3600, date: '2026-10-30', by: 'adam' }, { amount: 720, date: '2026-11-27', by: 'adam' }],
      invoices: [{ number: '0000999005', date: '2026-10-29', amount: 2880, receipt: 1 }, { number: '0000999006', date: '2026-10-31', amount: 720, receipt: 1, link: null }],
    })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '90100');
    const WRITES = /tableENRDE|receptionAnnulation|attachment\/upload|deleteAttachment|createEntete|ligneEng\/updates|table\.action|abandonENDRE/;
    const writes = () => mock.state.requests.filter((r) => WRITES.test(r.path)).length;
    const writesBefore = writes();
    const history = await service.orderHistory(order);
    assert.deepEqual(history.receipts.map((r) => [r.n, r.day, r.amount, r.invoices.map((i) => [i.number, i.files])]), [
      [1, '2026-10-30', 3600, [['0000999005', true], ['0000999006', false]]], [2, '2026-11-27', 720, []],
    ]);
    assert.equal(history.consistent, true);
    const files = await service.invoiceFiles(order, history.receipts[0].invoices[0]);
    assert.equal(files.length, 1);
    assert.equal(invoiceLink(files[0].link, DEMO_INVOICE_LINKS)?.name, 'Demo invoices', 'a link to the mock\'s invoice service');
    assert.deepEqual(await service.invoiceFiles(order, history.receipts[0].invoices[1]), [], 'no file');
    await assert.rejects(service.invoiceFiles(order, { ...history.receipts[0].invoices[0], piece: '1' }), (err) => err.i18n?.key === 'err.invoiceGone');
    assert.equal(requests(mock, 'piecesJointes.action?entityName=PieceComptable').length, 2, 'only the invoices asked');
    assert.equal(requests(mock, 'deleteAttachment').length + requests(mock, 'checkboxSelect').length, 0);
    assert.equal(writes(), writesBefore, 'reads only: nothing written, no receipt page opened');
    assert.equal(requests(mock, 'FROM_MENU_RECEPTION').length, 0);
    // Cancelled in Talentia: the latest receipt is no longer listed.
    const path = await (async () => { const s = await service.openSession('ENRDE'); await s.selectCompany('999001'); await s.listOrders(); return { s, p: await s.cancelReceiptPath(order) }; })();
    await path.s.cancelReceipt(path.p);
    await service.refreshOrders();
    const after = await service.orderHistory(service.orders.find((o) => o.number === '90100'));
    assert.deepEqual(after.receipts.map((r) => r.n), [1]);
    // Not in Talentia's receipts list: no history read.
    assert.equal(await service.orderHistory({ ...order, source: 'ledger' }), null);
  });

  it('says when Talentia refuses the history page', async (t) => {
    const { service } = await connected(t, { orders: [days({ montantReception: 720, dateReception: '2026-11-27' })], revision: 'fail' });
    await service.refreshOrders();
    await assert.rejects(service.orderHistory(service.orders.find((o) => o.number === '90100')), TalentiaError);
  });
});

describe('POs received in full and closed POs (the receipts list\'s "Réceptionnés" and "Soldés", observed 2026-11-30; "Tous", 2026-12-08)', () => {
  it('tells which list a page shows by its buttons', () => {
    const page = (...ids) => ids.map((id) => `<button type="button" id="engEngagementEntete.${id}" name="x">y</button>`).join('');
    assert.equal(listModeOf(page('selectAll', 'selectSolde', 'selectRecept')), 'default');
    assert.equal(listModeOf(page('selectSolde', 'selectRecept')), 'default');
    assert.equal(listModeOf(page('selectDefault', 'selectSolde', 'selectRecept')), 'all', '"Tous": its button became "Défaut"');
    assert.equal(listModeOf(page('selectDefault', 'selectSolde', 'selectNotRecept')), 'received');
    assert.equal(listModeOf(page('selectDefault', 'selectNotSolde', 'selectRecept')), 'closed');
    assert.equal(listModeOf(page('selectDefault', 'selectNotSolde', 'selectNotRecept')), null, 'both: not one of them');
    assert.equal(listModeOf('<p>no buttons</p>'), null);
  });

  it('reads them from Talentia\'s "Tous" list, the usual one untouched; a PO\'s lines and history through its own list', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      days({ montantReception: 720, dateReception: '2026-11-27' }),
      approved({ numeroEngagement: '95521', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400, dateReception: '2026-11-30', receptionBy: 'jroe',
        receipts: [{ amount: 8930, date: '2026-10-30', by: 'kmiller' }, { amount: 2470, date: '2026-11-30', by: 'jroe' }], invoices: [{ number: '0000999007', date: '2026-10-26', amount: 8930, receipt: 1 }],
        lines: [{ quantite: 1, prixUnitaire: 11400, montantHT: 11400 }] }),
      approved({ numeroEngagement: '95100', statusEngagement: '3', valueSatut: 'Réceptionné', isSolde: 'true', dateSolde: '2026-11-13', montantEngage: 9135, montantReception: 9135, dateReception: '2026-11-12' }),
    ] });
    await service.refreshOrders();
    assert.deepEqual(service.orders.filter((o) => o.source === 'reception').map((o) => o.number), ['90100'], 'the usual list: POs to receive only');
    // Read once connected, behind the approved POs (1.66).
    const closed = service.closedOrders;
    assert.deepEqual(closed.orders.map((o) => [o.number, o.source]), [['95521', 'received'], ['95100', 'closed']]);
    assert.deepEqual([closed.ok, closed.complete, closed.via], [true, true, 'all']);
    assert.deepEqual(['allAction', 'receptAction', 'soldeAction'].map((m) => requests(mock, `method=${m}`).length), [1, 0, 0], 'one list: "Tous"');
    const full = closed.orders[0];
    const { lines } = await service.orderLines(full);
    assert.equal(lines.length, 1, 'its lines, through the list it was read from');
    const history = await service.orderHistory(full);
    assert.deepEqual(history.receipts.map((r) => [r.n, r.amount, r.invoiced]), [[1, 8930, 8930], [2, 2470, 0]]);
    await service.refreshOrders();
    assert.deepEqual(service.orders.filter((o) => o.source === 'reception').map((o) => o.number), ['90100'], 'still the usual list');
  });

  it('shows "Tous" in a window (1.65): the usual list, the POs received in full and the closed ones; once shown, not asked again', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      days({ montantReception: 720, dateReception: '2026-11-27' }),
      approved({ numeroEngagement: '95521', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400 }),
      approved({ numeroEngagement: '95100', isSolde: 'true', dateSolde: '2026-11-13', montantEngage: 9135, montantReception: 6000 }),
      approved({ numeroEngagement: '95200', statusEngagement: '8' }),
    ] });
    const s = await service.openSession('ENRDE');
    await s.selectCompany('999001');
    assert.equal(s.listMode, 'default', 'as the page\'s buttons say');
    await s.showList('all');
    const toggles = mock.state.listModeToggles;
    await s.showList('all');
    assert.equal(mock.state.listModeToggles, toggles, 'already shown: nothing sent');
    assert.deepEqual((await s.listAllOrders()).orders.map((o) => o.number), ['90100', '95521', '95100']);
    mock.setScenario({ allListBroken: true });
    const other = await service.openSession('ENRDE');
    await other.selectCompany('999001');
    await assert.rejects(other.showList('all'), (err) => err.kind === ErrorKind.PROTOCOL && err.i18n?.key === 'err.listMode');
  });

  it('reads "Tous" in a window kept for it until connected again (1.65); Talentia not showing it, its two other lists at once', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      days({ montantReception: 720, dateReception: '2026-11-27' }),
      approved({ numeroEngagement: '95521', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400 }),
      approved({ numeroEngagement: '95100', isSolde: 'true', dateSolde: '2026-11-13', montantEngage: 9135, montantReception: 6000 }),
    ] });
    const windows = () => requests(mock, 'dashboardFunction.action?function=ENRDE').length;
    const opened = windows();
    const told = [];
    service.addEventListener('closed', (e) => told.push(e.detail.via));
    // Read once connected, behind the approved POs (1.66).
    assert.deepEqual(service.closedOrders.orders.map((o) => [o.number, o.source, o.mine]), [['95521', 'received', true], ['95100', 'closed', true]]);
    const kept = service.closedSession;
    assert.ok(kept);
    const pressed = requests(mock, 'method=allAction').length;
    await Promise.all([service.loadClosedOrders(), service.loadClosedOrders()]);
    assert.deepEqual([service.closedSession === kept, windows() - opened, requests(mock, 'method=allAction').length - pressed], [true, 0, 1], 'the same window again, one read for both calls');
    assert.equal((await service.connect()).status, 'connected');
    assert.equal(service.closedSession, null, 'a new connection: windows of its own');
    await service.receptionLoad;
    await service.closedLoad;
    assert.ok(service.closedSession && service.closedSession !== kept);
    mock.setScenario({ allListBroken: true });
    const lists = await service.loadClosedOrders();
    assert.deepEqual([lists.via, lists.ok, lists.orders.map((o) => [o.number, o.source])], ['lists', true, [['95521', 'received'], ['95100', 'closed']]]);
    assert.deepEqual([requests(mock, 'method=receptAction').length, requests(mock, 'method=soldeAction').length, service.closedSession], [1, 1, null]);
    assert.deepEqual(told, ['all', 'all', 'lists']);
  });

  it('reads the usual list in a window left on another one, should "Valider" keep it (1.65)', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      days({ montantReception: 720, dateReception: '2026-11-27' }),
      approved({ numeroEngagement: '95521', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400 }),
    ], validerKeepsMode: true });
    const s = await service.openSession('ENRDE');
    await s.selectCompany('999001');
    await s.showList('received');
    await s.selectCompany('999001');
    assert.equal(s.listMode, 'received', 'Valider kept it, as its buttons say');
    const usual = await service.readReceptionList(null, '999001', s);
    assert.deepEqual([usual.ok, usual.orders.map((o) => o.number), s.listMode], [true, ['90100'], 'default']);
    // "Tous" in the window kept for it: still shown after Valider, not pressed again.
    await service.loadClosedOrders();
    const toggles = mock.state.listModeToggles;
    assert.deepEqual((await service.loadClosedOrders()).orders.map((o) => o.number), ['95521']);
    assert.equal(mock.state.listModeToggles, toggles);
  });

  it('cancels the latest receipt of a PO received in full (it is to receive again), never an invoiced one: Talentia\'s words then', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      approved({ numeroEngagement: '95521', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400, dateReception: '2026-11-30', receptionBy: 'jroe',
        receipts: [{ amount: 8930, date: '2026-10-30', by: 'kmiller' }, { amount: 2470, date: '2026-11-30', by: 'jroe' }], invoices: [{ number: '0000999007', date: '2026-10-26', amount: 8930, receipt: 1 }] }),
      approved({ numeroEngagement: '96005', montantEngage: 9500, montantReception: 3800, dateReception: '2026-11-30', receptionBy: 'jroe',
        receipts: [{ amount: 1330, date: '2026-11-30', by: 'jroe' }, { amount: 2470, date: '2026-11-30', by: 'jroe' }],
        invoices: [{ number: '0000999010', date: '2026-11-28', amount: 1330, receipt: 1 }, { number: '0000999010', date: '2026-11-28', amount: 2470, receipt: 2 }] }),
    ] });
    const journal = [];
    const record = { start: (e) => journal.push(e), finish: (e) => journal.push(e) };
    const full = (await service.loadClosedOrders()).orders.find((o) => o.number === '95521');
    const res = await service.cancelReceipt(full, { shown: { day: '2026-11-30', by: 'jroe', total: 11400 }, journal: record });
    assert.deepEqual([res.outcome, res.amount, res.after, res.last], ['cancelled', 2470, 8930, { day: '2026-10-30', by: 'kmiller' }]);
    await service.refreshOrders();
    assert.equal(service.orders.find((o) => o.number === '95521')?.source, 'reception', 'to receive again');
    // Its latest receipt invoiced: Talentia refuses, says why; nothing changes.
    const invoiced = service.orders.find((o) => o.number === '96005');
    const refused = await service.cancelReceipt(invoiced, { shown: { day: '2026-11-30', by: 'jroe', total: 3800 }, journal: record });
    assert.deepEqual([refused.outcome, refused.message, refused.after], ['refused', 'Annulation impossible, dernière réception facturée', 3800]);
    assert.equal(journal.at(-1).message, 'Annulation impossible, dernière réception facturée');
    assert.equal(Number(mock.state.orders.find((o) => o.raw.numeroEngagement === '96005').raw.montantReception), 3800);
  });
});

describe('a read Talentia refuses as an old page\'s is done once more, from a new window', () => {
  it('reads once more on HTTP 500 or 403, never a third time, and never for anything else', async () => {
    const refused = (kind) => new TalentiaError(kind, 'refused');
    let calls = 0;
    const opened = [];
    const fresh = async () => { opened.push(opened.length + 1); return `s${opened.length}`; };
    assert.equal(await readOnceMore(async (s) => { calls++; if (s === 'old') throw refused(ErrorKind.SERVER); return s; }, fresh, 'old'), 's1');
    assert.equal(calls, 2);
    await assert.rejects(readOnceMore(async () => { throw refused(ErrorKind.FORBIDDEN); }, fresh), (e) => e.kind === ErrorKind.FORBIDDEN);
    assert.equal(opened.length, 3, 'a first try and one more');
    for (const kind of [ErrorKind.SIGNED_OUT, ErrorKind.VALIDATION, ErrorKind.PROTOCOL]) {
      let tries = 0;
      await assert.rejects(readOnceMore(async () => { tries++; throw refused(kind); }, fresh, 'old'));
      assert.equal(tries, 1, kind);
    }
  });

  it('opens a receipt from a new window when listaction answers 500 (an old page\'s token), and reports a second refusal', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    const po = service.orders.find((o) => o.number === '90100');
    mock.setScenario({ listaction500: 1 });
    const receipt = await service.openReceipt(po);
    assert.equal(receipt.lines.length, 1);
    mock.setScenario({ listaction500: 2 });
    const err = await service.openReceipt(po).catch((e) => e);
    assert.equal(err.kind, ErrorKind.SERVER);
  });

  it('reads the PO lists once more from a new window when the kept list page is refused', async (t) => {
    const { mock, service } = await connected(t, { orders: [days()] });
    await service.refreshOrders();
    const kept = service.listSession;
    kept.csrf = 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA';
    kept.http.request = ((request) => async (path, opts = {}) => {
      if (String(path).includes('listviews')) throw new TalentiaError(ErrorKind.SERVER, 'Erreur interne serveur', { status: 500 });
      return request(path, opts);
    })(kept.http.request.bind(kept.http));
    const orders = await service.refreshOrders();
    assert.ok(orders.some((o) => o.number === '90100'));
    assert.notEqual(service.listSession, kept, 'a new window');
    assert.ok(mock.state.requests.length > 0);
  });
});

describe('the receipt grid\'s requests', () => {
  it('builds the captured operations: the change, the row, then the final row and "Réceptionner"', () => {
    const session = new EngdeSession({ http: null }, { sid: '0.1', csrf: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH' }, 'ENRDE');
    const row = {
      id: '90000201', idTemp: '90000201', fkCategorie: 'HONORAIRE', fkFamille: 'HONO_IT', fkArticle: 'TEST-CATEGORY', referenceExterne: 'Prestations informatiques',
      libelle: 'PRJ-01001 - Data Engineer Alex MARTIN', dateRealisation: '2026-11-20', quantite: 27, prixUnitaire: 720, montantHT: 19440, fkSens: 1, fkCompte: '000000',
      quantiteSolde: 27, montantSolde: 19440, quantiteRecu: 0, quantiteRefus: 0, montantRecu: 0, quantiteReceptionne: 0, montantReceptionne: 0,
      oldMontantHT: 19440, oldQuantite: 27, oldPrixUnitaire: 720,
    };
    const [change, update] = session.receiptChangeOps(row, 5, { rowIndex: 0, uid: 'u-1' });
    assert.deepEqual(change.params, {
      __action: 'change', __ajaxSubmitMethod: 'true', __ajaxUrl: 'engagement/enggestion/engEngagementLigne/onQuantiteReceptionChanged.jsp',
      __collectionName: 'com.lswe.engagement.enggestion.engEngagementLigneTravailList', __controlPath: '/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action',
      __fieldFormat: '#,##0.000', __fieldName: 'quantiteRecu', __formAction: '/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.1',
      __formName: 'engEngagementLigneTravailForm', __itemClass: 'com.lswe.engagement.enggestion.dataobject.EngEngagementLigneTravail', __modulePrefix: '/engagement/enggestion',
      __redirect: 'true', __rowIndex: 0, __tableAction: '/engEngagementLigne/tableENRDE', __tableName: 'c_table', idTemp: '90000201', quantiteRecuValue: 5, quantiteRefusValue: 0,
    });
    // The captured row, key by key.
    const captured = {
      _defaultId: '', action: '', dateExclusion: '', dateRealisation: '2026-11-20', dirty: true, exclusionCommentaire: '', fkArticle: 'TEST-CATEGORY',
      ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [`fkAxe${i}`, ''])), fkCategorie: 'HONORAIRE', fkCodeTVA: '', fkCompte: '000000', fkFamille: 'HONO_IT',
      fkMotifExclusion: '', fkRubrique: '', fkSens: '1', fkUniteOeuvre: '', id: '90000201', idField: 'id', idTemp: '90000201', libelle: 'PRJ-01001 - Data Engineer Alex MARTIN',
      libelleMotifExclusion: '', montantHT: '19\u00a0440,00', montantReceptionne: '0,00', montantRecu: '0,00', montantSolde: '19\u00a0440,00', motifRefus: '', oldMontantHT: '19440',
      oldPrixUnitaire: '720', oldQuantite: '27', prixUnitaire: '720,00', quantite: '27,000', quantiteReceptionne: '0,000', quantiteRecu: '5,000', quantiteRefus: '0,000',
      quantiteSolde: '27,000', referenceExterne: 'Prestations informatiques', texteLigne: '', uid: 'u-1',
    };
    const own = Object.fromEntries(Object.entries(update.params).filter(([k]) => !k.startsWith('__')));
    assert.deepEqual(own, captured);
    const final = session.receiptUpdateOp({ ...row, quantiteReceptionne: 5, montantReceptionne: 3600 }, 5, { rowIndex: 0, final: true }).params;
    assert.deepEqual([final.action, final.montantReceptionne, final.quantiteReceptionne, 'uid' in final, 'dirty' in final], ['update', '3\u00a0600,00', '5,000', false, false]);
    assert.deepEqual(session.receiptSubmitOp(), {
      type: 'submit', path: '/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.1',
      params: { sessionId: '0.1', __formName: 'submitForm', CSRFTOKEN: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH', __formJveName: 'engEngagementLigneTravailForm', receptEng: 'Réceptionner' },
    });
    // The write: exactly the page's form, twice, then the button (captured tableENRDE.request.txt); nothing else.
    const { path, form } = session.receiptRequest('/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.1', session.receiptSubmitOp().params);
    assert.equal(path, '/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.1');
    assert.deepEqual(form.map(([k]) => k), ['sessionId', '__formName', 'CSRFTOKEN', '__formJveName', 'sessionId', '__formName', 'CSRFTOKEN', '__formJveName', 'receptEng']);
    for (const [redirect, params] of [
      ['/talentiafinance/engagement/enggestion/engEngagementLigne/table.action?sessionId=0.1', session.receiptSubmitOp().params],
      ['/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.2', session.receiptSubmitOp().params],
      ['/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.1', { ...session.receiptSubmitOp().params, receptEng: 'Abandonner' }],
      ['/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=0.1', null],
    ]) assert.throws(() => session.receiptRequest(redirect, params), (e) => e.i18n?.key === 'err.continuation', redirect);
  });
});
