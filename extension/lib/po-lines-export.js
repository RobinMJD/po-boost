// Purchase orders exported with their lines (1.69): each PO's lines as Talentia's view gives them, read once per PO (those
// a PO page, a read ahead or another export kept are reused), one at a time, the reads waiting while Talentia's lists are
// read or something is written, and stopped when asked; then the export's tables, with a sheet (or, in CSV, rows) of one
// row per line. Pure, but the reads (collectOrderLines).
import { isoDay } from './days.js';
import { roundMoney } from './format.js';
import { TalentiaError, ErrorKind } from './talentia/http.js';
import { lineCodes, lineRefOf } from './budget-ledger.js';

// The budget line IDs of a line, ", " between them: only as the organization's `budgets.lineRef` says (`ref`:
// lib/budget-ledger.js lineRefOf); without one, the line's *Référence externe* as it is. No code shape is assumed here.
export function budgetCodes(line, poLabel, ref = lineRefOf(null)) {
  return lineCodes({ reference: line?.reference, label: line?.description }, poLabel, ref).join(', ');
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round3 = (v) => Math.round(v * 1000) / 1000;

// Why a PO has no line rows: 'none' (Talentia shows it without lines), 'noView' (Talentia offers no view of it),
// 'notListed' (not in Talentia's lists now: a send, a PO closed long ago), 'stopped' (not read: stopped first),
// 'failed' (its read failed), 'signedOut'.
export const MISSING = Object.freeze(['none', 'noView', 'notListed', 'stopped', 'failed', 'signedOut']);

// The line columns (`t`: the texts' function), after the PO's.
export const lineColumns = (t) => [
  { header: t('xl.col.line'), type: 'int' }, { header: t('xl.col.lineId'), type: 'text' }, { header: t('xl.col.item'), type: 'text' },
  { header: t('xl.col.label'), type: 'text' }, { header: t('xl.col.quantity'), type: 'number' }, { header: t('xl.col.unit'), type: 'text' },
  { header: t('xl.col.unitPrice'), type: 'money' }, { header: t('xl.col.amount'), type: 'money' }, { header: t('xl.col.receivedQty'), type: 'number' },
  { header: t('xl.col.receivedAmount'), type: 'money' }, { header: t('xl.col.remainingQty'), type: 'number' }, { header: t('xl.col.remainingAmount'), type: 'money' },
  { header: t('xl.col.realisation'), type: 'date' }, { header: t('xl.col.budget'), type: 'text' }, { header: t('xl.col.note'), type: 'text' },
];

// A line's cells (`line`: lib/talentia/service.js lineOfRow; `index`: its place, from 0; `poLabel`: its PO's description;
// `ref`: the organization's budget line IDs, lib/budget-ledger.js lineRefOf).
// What is left: its amount less what it received; in quantity, from that amount at its unit price (Talentia's own
// quantity received can lag when receipts were entered by amount), else its quantity less Talentia's quantity received.
export function lineCells(line, index, poLabel, ref) {
  const quantity = num(line.quantity);
  const price = num(line.unitPrice);
  const amount = num(line.amount);
  const receivedAmount = num(line.receivedAmount);
  const leftAmount = roundMoney(Math.max(0, amount - receivedAmount));
  const leftQty = quantity > 0 && price > 0 ? round3(Math.max(0, quantity - receivedAmount / price)) : round3(Math.max(0, quantity - num(line.receivedQuantity)));
  return [index + 1, String(line.id || ''), String(line.item || ''), String(line.description || ''), quantity, String(line.unit || ''), price, amount,
    num(line.receivedQuantity), receivedAmount, leftQty, leftAmount, isoDay(line.realizationDate) || '', budgetCodes(line, poLabel, ref), ''];
}

// The table of lines: `head` a table of the POs (its columns, and a row per PO in `rows`' order: ui/po-columns.js
// exportTable), `rows` the list's rows, `linesOf(row)` → { lines (null: none read), missing }, `ref` (lineRefOf). One row per line, the PO's
// cells repeated; a PO without line rows keeps one, its line cells empty and its note saying why. `t`: the texts.
export function linesTable({ name, head, rows, linesOf, t, ref }) {
  const empty = lineColumns(t).map(() => '');
  const out = [];
  rows.forEach((r, i) => {
    const got = linesOf(r) || { lines: null, missing: 'stopped' };
    const lines = Array.isArray(got.lines) ? got.lines : [];
    if (!lines.length) {
      const note = [...empty];
      note[note.length - 1] = t(`xl.missing.${got.missing || 'none'}`);
      out.push([...head.rows[i], ...note]);
      return;
    }
    lines.forEach((l, k) => out.push([...head.rows[i], ...lineCells(l, k, r.o?.description, ref)]));
  });
  return { name, columns: [...head.columns, ...lineColumns(t)], rows: out };
}

// Waits while reading would get in the way: Talentia's lists being read (opening a window then empties their read,
// lib/talentia/windows.js), something being sent (`busy()`). Polled every 250 ms, 60 s at most; `stopped()` throws.
export async function waitQuiet(service, { busy = () => false, stopped = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const lists = () => service.state.status === 'connecting' || !!service.closedLoading || !!service.receptionLoading || (service.refreshQueued?.size || 0) > 0;
  for (let waited = 0; (busy() || lists()) && waited < 60000; waited += 250) {
    await sleep(250);
    stopped();
  }
}

// How long reading `left` POs takes, from what the reads took so far (`spent` ms for `done`), else ESTIMATE_MS each.
export const ESTIMATE_MS = 4000;
export const minutesLeft = (left, { done = 0, spent = 0 } = {}) => Math.ceil((left * (done ? spent / done : ESTIMATE_MS)) / 60000);
// From how many POs to read the export says first how long it may take (1.81): read one at a time, to spare Talentia,
// 1,000 POs take about an hour.
export const MANY_LINE_READS = 1000;
// How many of `items` (as collectOrderLines takes them) would be read from Talentia: those it lists, whose lines are not kept.
export const linesToRead = (service, items) => items.filter((it) => it.readable && !(it.order?.number && service.cachedDetail?.('lines', it.order))).length;

// Each PO's lines: `items` [{ key, order, readable }] (readable: Talentia's lists hold it now). Those kept are reused
// (service.cachedDetail), the others read one at a time (service.orderLines: its view, never a receipt page). `signal`:
// stops before the next read; what was read is kept, the rest marked 'stopped'. Resolves to { lines: Map key →
// { lines, missing }, stopped, read (how many read now), kept (how many reused) }. `onProgress({ done, total, toRead,
// readNow, spent, order })`.
export async function collectOrderLines({ service, items, busy = () => false, signal = null, onProgress = () => {}, sleep, now = () => Date.now() }) {
  const out = new Map();
  const toRead = [];
  let kept = 0;
  for (const it of items) {
    const cached = it.order?.number ? service.cachedDetail?.('lines', it.order) : undefined;
    if (cached !== undefined && Array.isArray(cached?.lines)) {
      out.set(it.key, { lines: cached.lines, missing: cached.lines.length ? null : 'none' });
      kept += 1;
    } else if (!it.readable || !it.order?.id) out.set(it.key, { lines: null, missing: 'notListed' });
    else toRead.push(it);
  }
  let stopped = false;
  let readNow = 0;
  let spent = 0;
  const halt = () => {
    if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
  };
  try {
    for (const it of toRead) {
      halt();
      onProgress({ done: readNow, total: items.length, toRead: toRead.length, readNow, spent, order: it.order });
      await waitQuiet(service, { busy, stopped: halt, sleep });
      const began = now();
      try {
        const read = await service.orderLines(it.order);
        out.set(it.key, Array.isArray(read?.lines) ? { lines: read.lines, missing: read.lines.length ? null : 'none' } : { lines: null, missing: 'noView' });
      } catch (err) {
        if (err instanceof TalentiaError && err.kind === ErrorKind.SIGNED_OUT) {
          for (const rest of toRead) if (!out.has(rest.key)) out.set(rest.key, { lines: null, missing: 'signedOut' });
          stopped = true;
          break;
        }
        out.set(it.key, { lines: null, missing: 'failed' });
      }
      readNow += 1;
      spent += now() - began;
    }
  } catch (err) {
    if (err?.name !== 'AbortError') throw err;
    stopped = true;
  }
  for (const it of toRead) if (!out.has(it.key)) out.set(it.key, { lines: null, missing: 'stopped' });
  onProgress({ done: readNow, total: items.length, toRead: toRead.length, readNow, spent, order: null });
  return { lines: out, stopped, read: readNow, kept };
}
