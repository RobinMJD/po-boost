// Entering a receipt ("Réception partielle") as Talentia's page does it, in
// a window of its own opened for it on the receipts list (ENRDE): Talentia checks each line's quantity as it is entered
// (its working copy only: nothing is saved); then the only write, "Réceptionner", is sent once and checked on Talentia's
// list. Opening the page locks the PO until it is left (observed 2026-11-28): PO Boost opens it only once the user
// confirmed the receipt, and does it all at once (receive()). "Réception Annulation" (a GET that writes) only through
// TalentiaService.cancelReceipt, once the user confirmed it (1.49). A final receipt (1.77, "Réception avec blocage",
// `final`) opens the same page from its own menu entry and is entered the same way, field for field (observed
// 2026-12-15); only what follows differs: Talentia lists the PO to receive no more. "Réception totale" has a form of its
// own (lib/talentia/engde.js openTotalReceipt).
import { uuid, sameOrder } from './engde.js';
import { TalentiaError, ErrorKind, readOnceMore } from './http.js';
import * as P from './parse.js';
import { roundMoney, lineTotalCents, todayIso } from '../format.js';
import { totalDateProblem, poDateOf } from '../total-receipt.js';

// Statuses that stop "Réceptionner": Talentia's error (a quantity above what is still expected, observed), and PO Boost's
// own: being checked, Talentia's amount not quantity × unit price, the check failed.
const BLOCKING = new Set(['error', 'checking', 'mismatch', 'failed']);
const num = (v) => (v == null || v === '' ? 0 : typeof v === 'number' ? v : P.frAmount(v) ?? (Number(v) || 0));

// Whether Talentia lets a field of a row be entered: each row says so (its tsweRowInfo), not the grid. In a read, the
// accesses follow the grid's editable columns ('never': closed); in an answer, they are by field.
function fieldOpen(row, editable, field) {
  const info = row?.tsweRowInfo;
  if (info && !Array.isArray(info) && info.accesses) return info.accesses[field] === true;
  const i = (editable || []).indexOf(field);
  const access = Array.isArray(info) && Array.isArray(info[8]) && i >= 0 ? info[8][i] : undefined;
  return access === undefined ? i >= 0 && field === 'quantiteRecu' : access !== 'never';
}
// A line received by its quantity (quantiteRecu), or by its amount (montantRecu: a line of quantity 0, such as licenses
// or fixed-price work; observed 2026-11-28). Talentia opens one or the other.
const byAmountOf = (row, editable) => !fieldOpen(row, editable, 'quantiteRecu') && fieldOpen(row, editable, 'montantRecu');

function lineOf(row, index, editable) {
  const byAmount = byAmountOf(row, editable);
  return {
    index, uid: uuid(), row, seq: 0, byAmount,
    description: String(row.libelle || ''), reference: String(row.referenceExterne || ''), item: String(row.fkArticle || ''), unit: String(row.fkUniteOeuvre || ''),
    quantity: num(row.quantite), unitPrice: num(row.prixUnitaire), amount: num(row.montantHT),
    // Still expected: earlier receipts deducted (observed; they do not change while entering).
    expectedQuantity: num(row.quantiteSolde), expectedAmount: num(row.montantSolde),
    open: fieldOpen(row, editable, byAmount ? 'montantRecu' : 'quantiteRecu'),
    // This receipt: the quantity (or amount, `byAmount`) entered and the amount Talentia computed for it; Talentia's
    // status and message.
    entered: 0, received: 0, status: null, message: '', error: null,
  };
}

// The receipt of this PO sent from PO Boost and not confirmed yet, unless it is the one the user was shown (`seen`: its
// id). Asked under the PO's receipt lock, so another tab's receipt is seen; its record not readable, nothing is entered.
export async function pendingReceipt(journal, company, poId, seen = null) {
  const found = journal?.pending ? await journal.pending(company, String(poId)) : null;
  return found && found.id !== seen ? found : null;
}

// The record of a write completed, once Talentia answered. A failure here (this browser's storage) changes nothing to what
// Talentia did: the write's own outcome is told, and its record stays 'sending', said as not confirmed next time.
export async function finishRecord(journal, entry) {
  try {
    await journal?.finish(entry);
  } catch { /* its record left 'sending' says it */ }
}

// A receipt's date fits: not after today, not before the PO's own date (as "Réception totale", 1.77).
function checkDate(date, order) {
  const problem = date ? totalDateProblem(date, { today: todayIso(), poDate: poDateOf(order) }) : null;
  if (!problem) return;
  const po = String(order.number);
  throw new TalentiaError(ErrorKind.VALIDATION, `The receipt date of PO ${po} cannot be used.`, { code: 'date', i18n: { key: `err.totalDate.${problem}`, params: { po } } });
}

export class Receipt {
  constructor(service, session, { order, company, page, rows, editable, final = false }) {
    this.service = service;
    // A final receipt (1.77): the PO is received no more afterward.
    this.final = final;
    this.session = session;
    this.order = order;
    this.company = company;
    // The date Talentia opened the receipt with (the day it was opened), then the one it set back.
    this.date = page.date;
    this.totals = { ...page.totals };
    // What Talentia's list said was received before, when the receipt was opened.
    this.before = order.received;
    this.lines = rows.map((row, i) => lineOf(row, i, editable));
    this.queue = Promise.resolve();
    this.done = false;
  }

  // The receipt of `order` (a PO of the receipts list): a new window, the list read there (what was received before is
  // read in it: it is how the receipt is recognized afterward), the PO's "Réception partielle", its lines. A read refused
  // as an old page's is done once more from another new window. Throws, saying why, when the PO is no longer to receive
  // or Talentia offers no partial receipt for it.
  static async open(service, order, { final = false } = {}) {
    const company = order.company || service.company;
    const po = String(order.number);
    return readOnceMore(async (session) => {
      await session.selectCompany(company);
      const { orders } = await session.listAllOrders();
      const row = orders.find((o) => sameOrder(o, order));
      if (!row) throw new TalentiaError(ErrorKind.VALIDATION, `PO ${po} is no longer in Talentia's list of POs to receive.`, { i18n: { key: 'err.receiptNotListed', params: { po } } });
      const mark = await service.sessionMark().catch(() => null);
      const page = await service.openReceiptPage(session, row, company, mark, { final });
      if (!page) {
        throw new TalentiaError(ErrorKind.VALIDATION, `Talentia offers no ${final ? 'final' : 'partial'} receipt for PO ${po}.`, {
          code: 'notOffered', i18n: { key: final ? 'err.finalNotOffered' : 'err.receiptNotOffered', params: { po, actions: (session.offeredActions || []).join(', ') || '—' } },
        });
      }
      // The page is open, the PO locked: recorded at once, and from here on every way out leaves it (Abandonner).
      await service.recordReceipt(session.sid, po, company, mark);
      let rows;
      try {
        rows = await session.readLines();
        if (!rows.length) throw new TalentiaError(ErrorKind.PROTOCOL, `Talentia showed no line to receive for PO ${po}.`, { i18n: { key: 'err.receiptNoLines', params: { po } } });
      } catch (err) {
        service.forgetReceipt(session.sid, { left: await session.abandonReceipt().then(() => true, () => false) });
        throw err;
      }
      const receipt = new Receipt(service, session, { order: row, company, page, rows, editable: session.lastEditable || [], final });
      service.trackReceipt(receipt);
      return receipt;
    }, () => service.openSession('ENRDE'));
  }

  // The whole receipt in one go, once the user confirmed it (1.36): Talentia's receipt page opened (the PO is locked from
  // here), the date set, each quantity (or amount) entered and checked by Talentia, then "Réceptionner" (submit()) only
  // when Talentia accepted every line and computed the amount confirmed. Every other way out leaves the page (Abandonner).
  // `plan`: the lines the values were typed against (lib/receipt-plan.js); `values`: index → the quantity received, or the
  // amount on a line by amount; `amount`: what the user confirmed; `date`: the receipt's day. Resolves to submit()'s result; or, nothing written, to
  // { outcome: 'refused', lines } (Talentia refused a line: its words) or { outcome: 'changed', reason } (Talentia's
  // lines, date or amount are not the ones confirmed; 'received': a receipt booked or canceled since the list the user
  // saw, with what Talentia's list says now). Throws when nothing was written for another reason.
  // `final` (1.77): a final receipt ("Réception avec blocage"): its ordered amount must be the one shown too.
  // `seen`: the unconfirmed receipt of this PO the user was shown and went past; any other stops this one ('pending').
  static async receive(service, order, { plan, values, amount, date = null, journal = null, final = false, seen = null }) {
    const pending = await pendingReceipt(journal, order.company || service.company, order.id, seen);
    if (pending) return { outcome: 'changed', reason: 'pending', pending };
    checkDate(date, order);
    const receipt = await Receipt.open(service, order, { final });
    try {
      // What was received when the user planned this receipt (`order`, the list the dialog opened on, maybe hours old)
      // against Talentia's list read now: received since (in Talentia, by a colleague, in another tab) or canceled, the
      // plan is stale and nothing is entered (1.47.1).
      const shown = Number(order.received) || 0;
      const now = Number(receipt.before) || 0;
      const lastShown = String(order.raw?.dateReception || '').slice(0, 10);
      const lastNow = String(receipt.order.raw?.dateReception || '').slice(0, 10);
      const reordered = final && Math.abs((Number(receipt.order.amount) || 0) - (Number(order.amount) || 0)) > 0.005;
      if (reordered || Math.abs(now - shown) > 0.005 || (lastShown && lastNow && lastShown !== lastNow)) {
        return { outcome: 'changed', reason: 'received', before: now, last: lastNow || null, by: String(receipt.order.raw?.receptionBy || '') || null };
      }
      checkDate(date, receipt.order);
      // Each line received now, on the receipt page: the line of the same id (the page leaves out lines with nothing left
      // to receive, observed 2026-11-28); without ids, the same place in the same number of lines. Same unit price, same
      // way of receiving it (quantity or amount), open.
      const ids = plan.lines.every((p) => p.id) && receipt.lines.every((l) => String(l.row?.id || ''));
      const onPage = (p) => (ids ? receipt.lines.find((l) => String(l.row.id) === p.id) : receipt.lines.length === plan.lines.length ? receipt.lines[p.index] : null);
      const pairs = [...values].map(([index, value]) => [plan.lines[index], onPage(plan.lines[index] || {}), value]);
      const same = pairs.every(([p, l]) => p && l && l.open && l.byAmount === !!p.byAmount && Math.abs(l.unitPrice - p.unitPrice) <= 0.005);
      if (!same) return { outcome: 'changed', reason: 'lines' };
      if (date && date !== receipt.date && (await receipt.setDate(date)) !== date) return { outcome: 'changed', reason: 'date', date: receipt.date };
      // Lines are named as shown (the view's place), in what is said and in the journal.
      for (const [p, line] of pairs) line.planIndex = p.index;
      for (const [, line, value] of pairs) await receipt.check(line.index, value);
      const refused = receipt.lines.filter((l) => BLOCKING.has(l.status));
      if (refused.length) {
        return {
          outcome: 'refused',
          lines: refused.map((l) => ({ index: l.planIndex ?? l.index, status: l.status, message: l.message, error: l.error, received: l.received, entered: l.entered, unitPrice: l.unitPrice, expected: l.expected })),
        };
      }
      if (Math.abs(receipt.amount - amount) > 0.01) return { outcome: 'changed', reason: 'amount', amount: receipt.amount };
      return await receipt.submit({ journal });
    } finally {
      if (!receipt.done) await receipt.close();
    }
  }

  // Leaves the receipt page without booking (Abandonner, in its window): Talentia drops what was entered and releases the
  // PO's lock. Once; never once Réceptionner was sent (submit() leaves the page itself when it was not booked: `afterWrite`).
  // Resolves to whether Talentia answered; a failure is kept (`closeError`), never thrown: the caller is leaving.
  close({ keepalive = false, afterWrite = false } = {}) {
    if (this.closing) return this.closing;
    if (this.done && !afterWrite) return Promise.resolve(false);
    // Leaving as the page closes, its record goes at once (nothing runs after); otherwise once Talentia answered: a page
    // not left stays recorded, to be tried again (TalentiaService.recoverReceipts).
    if (keepalive) this.untrack();
    else this.service.openReceipts.delete(this);
    this.closing = (keepalive ? this.session.abandonReceipt({ keepalive }) : this.queued(() => this.session.abandonReceipt()))
      .then(() => {
        if (!keepalive) this.untrack();
        return true;
      }, (err) => {
        this.closeError = err;
        if (!keepalive) this.untrack({ record: false });
        return false;
      });
    return this.closing;
  }

  untrack({ record = true } = {}) {
    this.service.untrackReceipt(this, { record });
  }

  // One request at a time in this window, in the order asked.
  queued(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(() => {}, () => {});
    return next;
  }

  // Talentia's check of `quantity` received on line `index` (its amount, on a line by amount), on its working copy
  // (nothing is saved). Resolves to the line as Talentia sees it now (status 'failed' with `error` when the check could
  // not be made), or to null when a newer check of the same line overtook it (the newer one tells).
  check(index, quantity) {
    const line = this.lines[index];
    if (!line || this.done || this.closing) return Promise.resolve(null);
    const seq = ++line.seq;
    line.status = 'checking';
    return this.queued(async () => {
      if (seq !== line.seq) return null;
      try {
        const updates = await this.session.lineUpdates(this.session.receiptChangeOps(line.row, quantity, { rowIndex: index, uid: line.uid, byAmount: line.byAmount }),
          `receipt ${line.byAmount ? 'amount' : 'quantity'}, line ${index + 1}`);
        // This line's row in Talentia's answer (its place, and its idTemp when it says one, as a PO's lines are matched),
        // the last one given (1.64.1).
        const row = [...updates].reverse().find((u) => u?.row && typeof u.row === 'object' && Number(u.rowIndex) === index
          && (u.row.idTemp == null || String(u.row.idTemp) === String(line.row.idTemp)))?.row;
        if (!row) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not answer for the receipt line.', { i18n: { key: 'err.receiptLine' } });
        for (const u of updates) Object.assign(this.totals, P.receiptTotalsOf(u?.externalUpdates));
        this.take(line, row, quantity);
      } catch (err) {
        if (seq === line.seq) Object.assign(line, { status: 'failed', message: '', error: err });
        this.service.handleSignedOut(err);
      }
      return seq === line.seq ? line : null;
    });
  }

  // A line as Talentia answered: its amount for this receipt (expected: quantity × unit price, or the amount entered on a
  // line by amount), its status and its own message, shown as Talentia words it.
  take(line, row, quantity) {
    const info = row.tsweRowInfo && !Array.isArray(row.tsweRowInfo) ? row.tsweRowInfo : {};
    line.row = { ...line.row, ...row };
    line.entered = quantity;
    line.received = num(row.montantReceptionne);
    line.error = null;
    if (info.accesses) line.open = info.accesses[line.byAmount ? 'montantRecu' : 'quantiteRecu'] === true;
    // Half-up on the exact product, as Talentia computes it (0.5 × 300.03 = 150.02, 1.64.1).
    const expected = line.byAmount ? roundMoney(quantity) : lineTotalCents(quantity, line.unitPrice) / 100;
    line.expected = expected;
    if (info.status === 'error') Object.assign(line, { status: 'error', message: String(info.statusMessage || '') });
    else if (Math.abs(line.received - expected) > 0.01) Object.assign(line, { status: 'mismatch', message: '' });
    else Object.assign(line, { status: info.status || null, message: '' });
  }

  // This receipt's amount, as Talentia computed it, line by line.
  get amount() {
    return roundMoney(this.lines.reduce((sum, l) => sum + (l.entered > 0 ? l.received : 0), 0));
  }

  get blocked() {
    return this.lines.some((l) => BLOCKING.has(l.status));
  }

  // A quantity on some line, every line checked by Talentia and none in error. Talentia flags a quantity above what is
  // still expected at once (observed); whether its save would refuse it is not known: PO Boost never sends one.
  get ready() {
    return !this.done && this.lines.some((l) => l.entered > 0) && !this.blocked;
  }

  // The receipt date, as the page sends it when it changes: resolves to the date Talentia set back.
  setDate(iso) {
    return this.queued(async () => {
      const set = await this.session.setReceiptDate(iso);
      if (set) this.date = set;
      return this.date;
    });
  }

  // WRITE, once, after the user confirmed. Talentia's list is read again first, in a new window: another receipt of the PO
  // booked since this one opened stops here, nothing written. Then the lines and "Réceptionner" (the request the grid
  // answers, checked before anything is sent), then the list once more, in that same window (1.64.1; never the receipt
  // page's own, which holds the PO). `journal`: { start(entry), finish(entry) }, the record of this receipt, written
  // before the write (no record, no write) and after.
  // Resolves to { outcome: 'booked' | 'left' | 'unknown', amount, date, before, after, by, failure }. Throws when nothing
  // was written.
  async submit({ journal = null } = {}) {
    await this.queue;
    if (!this.ready) throw new TalentiaError(ErrorKind.VALIDATION, 'This receipt cannot be booked as it is.', { i18n: { key: 'err.receiptNotReady' } });
    const po = String(this.order.number);
    const amount = this.amount;
    const date = this.date;
    const now = await this.service.readReceptionList(null, this.company);
    if (!now.ok) throw now.error || new TalentiaError(ErrorKind.SERVER, 'Talentia\'s list of POs to receive could not be read.', { i18n: { key: 'err.receiptList' } });
    const current = now.orders.find((o) => sameOrder(o, this.order));
    if (!current) throw new TalentiaError(ErrorKind.VALIDATION, `PO ${po} is no longer in Talentia's list of POs to receive.`, { i18n: { key: 'err.receiptNotListed', params: { po } } });
    if (Math.abs(current.received - this.before) > 0.005) {
      throw new TalentiaError(ErrorKind.VALIDATION, `Another receipt of PO ${po} was booked meanwhile.`, { i18n: { key: 'err.receiptChanged', params: { po } } });
    }
    const lines = this.lines.filter((l) => l.entered > 0);
    const updates = await this.queued(() => this.session.lineUpdates([
      ...lines.map((l) => this.session.receiptUpdateOp(l.row, l.entered, { rowIndex: l.index, final: true, byAmount: l.byAmount })),
      this.session.receiptSubmitOp(),
    ], 'receipt'));
    const next = updates.find((u) => u && u.redirect);
    if (!next) throw new TalentiaError(ErrorKind.PROTOCOL, 'Talentia did not answer "Réceptionner".', { i18n: { key: 'err.receiptNoSubmit' } });
    const request = this.session.receiptRequest(next.redirect, next.redirectParam);
    const entry = {
      id: `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, ...(this.final ? { kind: 'final' } : {}),
      company: this.company, poId: String(this.order.id), po, amount, date, before: current.received, at: Date.now(), outcome: 'sending',
      lines: lines.map((l) => (l.byAmount ? { n: l.planIndex ?? l.index, a: l.entered } : { n: l.planIndex ?? l.index, q: l.entered })),
    };
    if (journal) await journal.start(entry);
    this.done = true;
    let response = null;
    let failure = null;
    try {
      response = await this.session.submitReceipt(request);
    } catch (err) {
      // It never left: nothing booked, and the page still to be left as any other (close()).
      if (err?.notSent) {
        this.done = false;
        await finishRecord(journal, { ...entry, outcome: 'notBooked', checkedAt: Date.now() });
        throw err;
      }
      failure = err;
    }
    const clean = !failure && !!response && !response.redirected && !response.error && response.status < 400;
    const result = {
      amount, date, before: current.received, response, failure,
      ...(await (this.final ? this.verifyFinal(amount, current.received, date, now.session, clean) : this.verify(amount, current.received, date, now.session))),
    };
    await finishRecord(journal, { ...entry, outcome: result.outcome, after: result.after ?? null, checkedAt: Date.now() });
    // Booked: Talentia left the page (and released the PO). Otherwise the page may still hold the PO: left with Abandonner,
    // which drops only what was not saved (a saved receipt is canceled only by Réception Annulation, never sent here).
    if (result.outcome === 'booked' || result.outcome === 'left') this.untrack();
    else await this.close({ afterWrite: true });
    return result;
  }

  // Talentia's list, in `session` (the window of the read before the write) or a new window: booked when the PO's
  // received amount grew by `amount` (±0.01), its last receipt on `date`, by this user; 'left' when the PO is no longer to
  // receive and Talentia lists it with its POs received in full, this receipt its latest just as for 'booked' (1.64.4: a
  // PO no longer listed is never taken for received without it); otherwise unknown (the user is told to look in Talentia
  // before receiving it again).
  // A final receipt (1.77), read back: Talentia's receipts list in `session` (or a new window), then, the PO no longer
  // there, its row in the PO management list's "Tous" (TalentiaService.rowAfterTotal). 'booked' when its received amount
  // grew by `amount` (±0.01), its latest receipt on `date`, by this user (`listed`: whether Talentia still lists it to
  // receive); 'notBooked' when Talentia answered cleanly (`clean`) and nothing was received; otherwise 'unknown'.
  async verifyFinal(amount, before, date, session = null, clean = false) {
    const unknown = (err = null, listed = null) => ({ outcome: 'unknown', after: null, listed, ...(err ? { verifyError: err } : {}) });
    let list;
    try {
      list = await this.service.readReceptionList(null, this.company, session);
    } catch (err) {
      return unknown(err);
    }
    if (!list.ok) return unknown(list.error || null);
    const listed = list.orders.find((o) => sameOrder(o, this.order)) || null;
    let row = listed;
    if (!row) {
      try {
        row = await this.service.rowAfterTotal(this.order, this.company);
      } catch (err) {
        return unknown(err, false);
      }
    }
    if (!row) return unknown(null, false);
    const me = String(this.service.state?.requester || '').toLowerCase();
    const by = String(row.raw?.receptionBy || '');
    const after = Number(row.received) || 0;
    if (Math.abs(after - (before + amount)) <= 0.01 && String(row.raw?.dateReception || '').slice(0, 10) === date && by.toLowerCase() === me) {
      return { outcome: 'booked', after, by, listed: !!listed, row };
    }
    return { outcome: clean && Math.abs(after - before) <= 0.005 ? 'notBooked' : 'unknown', after, by, listed: !!listed, row };
  }

  async verify(amount, before, date, session = null) {
    let list;
    try {
      list = await this.service.readReceptionList(null, this.company, session);
    } catch (err) {
      return { outcome: 'unknown', after: null, verifyError: err };
    }
    if (!list.ok) return { outcome: 'unknown', after: null, verifyError: list.error || null };
    const me = String(this.service.state?.requester || '').toLowerCase();
    const byOf = (row) => String(row.raw?.receptionBy || '');
    const ours = (row) => Math.abs(row.received - (before + amount)) <= 0.01 && String(row.raw?.dateReception || '').slice(0, 10) === date
      && byOf(row).toLowerCase() === me;
    const row = list.orders.find((o) => sameOrder(o, this.order));
    if (!row) {
      let full;
      try {
        full = await this.service.readModeList('received', this.company, list.session);
      } catch (err) {
        return { outcome: 'unknown', after: null, verifyError: err };
      }
      const there = full.ok ? full.orders.find((o) => sameOrder(o, this.order)) : null;
      if (!there) return { outcome: 'unknown', after: null, ...(full.ok ? {} : { verifyError: full.error || null }) };
      return { outcome: ours(there) ? 'left' : 'unknown', after: there.received, by: byOf(there), row: there };
    }
    return { outcome: ours(row) ? 'booked' : 'unknown', after: row.received, by: byOf(row), row };
  }
}
