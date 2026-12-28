// VDoc's table of invoices read for their payment (1.98, optional vdoc.invoices.payments): one row per invoice, what
// each one is on a given day, and the figures made of them. Pure: no network, no storage.
import { decodeEntities, stripTags } from '../talentia/parse.js';
import { vdocInvoicePath } from './parse.js';

// "Due soon": due within this many days.
export const DUE_SOON_DAYS = 14;
// Rows kept in this browser, the latest fiscal years first.
const MAX_YEARS = 3;
const MAX_ROWS = 5000;
const REQUIRED = ['supplierColumn', 'amountColumn', 'currencyColumn', 'dueDateColumn', 'paymentDateColumn', 'fiscalYearColumn'];

const cellText = (v) => stripTags(String(v ?? '')).slice(0, 200);

// "1 234,56", "1,234.56", "1.234.567" or "(12.50)": with both marks the last one is the decimal one, and a mark given
// more than once separates thousands. Null when it is not a number.
export function paymentNumber(raw) {
  let s = cellText(raw).replace(/[\s\u00a0\u202f']|€|\$|£|[A-Za-z]{3}/g, '');
  const negative = /^\(.*\)$/.test(s) || s.startsWith('-') || s.endsWith('-');
  s = s.replace(/^[(-]+|[)-]+$/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const mark = s[last];
  const decimal = last >= 0 && (s.includes(mark === ',' ? '.' : ',') || s.indexOf(mark) === last) ? last : s.length;
  const n = Number(`${s.slice(0, decimal).replace(/[.,]/g, '')}.${s.slice(decimal + 1) || 0}`);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

// The table's dates (dd/MM/yyyy) as yyyy-MM-dd; null when empty or not a day.
export function paymentDate(raw) {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/.exec(cellText(raw));
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

// Every text a table's definition names, so that a column VDoc leaves out of a row still counts as there.
function namesIn(value, out = new Set(), depth = 0) {
  if (typeof value === 'string') out.add(value);
  else if (value && typeof value === 'object' && depth < 5) for (const [k, v] of Object.entries(value)) { out.add(k); namesIn(v, out, depth + 1); }
  return out;
}

// The table's answer as invoices, `source` being the settings' vdoc.invoices; null when it is not that table, or lacks
// a column the settings name (every invoice would then read as not paid).
export function parsePaymentRows(json, { linkColumn, poColumn, payments: columns }, origin) {
  let data;
  try { data = JSON.parse(json); } catch { return null; }
  if (!data || data.error || !Array.isArray(data.rows) || !columns) return null;
  const rows = data.rows.filter((r) => r && typeof r === 'object');
  if (rows.length) {
    const named = namesIn(data.definition);
    const all = [poColumn, linkColumn, ...REQUIRED.map((k) => columns[k])];
    if (all.some((c) => !named.has(c) && !rows.some((r) => Object.hasOwn(r, c)))) return null;
  }
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const po = cellText(r[poColumn]);
    const row = {
      po: /^\d+$/.test(po) ? po : '',
      number: decodeEntities(cellText(r[linkColumn])),
      path: vdocInvoicePath(r[linkColumn], origin),
      supplier: cellText(r[columns.supplierColumn]),
      amount: paymentNumber(r[columns.amountColumn]),
      currency: cellText(r[columns.currencyColumn]).toUpperCase(),
      due: paymentDate(r[columns.dueDateColumn]),
      paid: paymentDate(r[columns.paymentDateColumn]),
      fy: cellText(r[columns.fiscalYearColumn]),
      type: columns.typeColumn ? cellText(r[columns.typeColumn]) : '',
    };
    if (!row.number && !row.path) continue;
    // The same invoice twice (one line per budget imputation, say) is one; different amounts stay apart.
    const id = row.path ? JSON.stringify(row) : null;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    out.push(row);
  }
  return out;
}

// What was read kept with what was read before: a read replaces the fiscal years it has and keeps the others (the table
// holds the current year only). `table` names the table, another one starting over.
export function mergePayments(saved, rows, at, table) {
  const years = new Map(Object.entries(saved?.table === table ? saved.years || {} : {}));
  years.delete('');
  const read = new Map();
  for (const row of rows) {
    if (!read.has(row.fy)) read.set(row.fy, []);
    read.get(row.fy).push(row);
  }
  for (const [fy, list] of read) years.set(fy, { at, rows: list });
  const latest = [...years].sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }));
  let room = MAX_ROWS;
  const kept = latest.slice(0, MAX_YEARS).filter(([, y], i) => {
    if (i && y.rows.length > room) return false;
    room -= y.rows.length;
    return true;
  });
  return { table, readAt: at, years: Object.fromEntries(kept.map(([fy, y]) => [fy, { at: y.at, rows: y.rows.slice(0, MAX_ROWS) }])) };
}

// The kept invoices, each marked `stale` when the last read no longer had its fiscal year.
export function savedRows(saved) {
  return Object.values(saved?.years || {}).flatMap((y) => (y.rows || []).map((r) => ({ ...r, stale: y.at !== saved.readAt })));
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// What an invoice is on `today` (yyyy-MM-dd): 'paid' (on `day`), 'paymentDated' (a payment date to come), 'overdue'
// (by `days`), 'due' (`day`, in `days`), 'noDue' (no due date, not paid), or 'unknown' (VDoc's list no longer has its
// year, so it may have been paid since).
export function invoiceState(row, today) {
  if (row.paid) return { kind: row.paid <= today ? 'paid' : 'paymentDated', day: row.paid };
  if (row.stale) return { kind: 'unknown', day: row.due || null };
  if (!row.due) return { kind: 'noDue' };
  const days = daysBetween(today, row.due);
  return days < 0 ? { kind: 'overdue', day: row.due, days: -days } : { kind: 'due', day: row.due, days };
}

// One total per currency, never mixed: [{ currency, amount, count, noAmount }].
export function totalsByCurrency(rows) {
  const out = new Map();
  for (const r of rows) {
    const t = out.get(r.currency) || { currency: r.currency, amount: 0, count: 0, noAmount: 0 };
    t.count += 1;
    if (r.amount == null) t.noAmount += 1;
    else t.amount = Math.round((t.amount + r.amount) * 100) / 100;
    out.set(r.currency, t);
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

// The invoices to check on `today`: overdue (the oldest first), due within DUE_SOON_DAYS, and those without a PO number
// in VDoc's last list.
export function invoicesToCheck(rows, today) {
  const withState = rows.map((row) => ({ row, state: invoiceState(row, today) }));
  const byDue = (a, b) => (a.row.due || '').localeCompare(b.row.due || '');
  return {
    overdue: withState.filter((x) => x.state.kind === 'overdue').sort(byDue),
    dueSoon: withState.filter((x) => x.state.kind === 'due' && x.state.days <= DUE_SOON_DAYS).sort(byDue),
    noPo: withState.filter((x) => !x.row.po && !x.row.stale).sort(byDue),
  };
}

// Payment dates compared with due dates, by supplier: { suppliers: [{ supplier, count, average, late }], count, left }.
// `average`: days paid after the due date (negative: before). `left`: invoices without both dates, or paid later on.
export function supplierDelays(rows, today) {
  const by = new Map();
  let left = 0;
  let count = 0;
  for (const r of rows) {
    if (!r.paid || !r.due || r.paid > today) { left += 1; continue; }
    const key = r.supplier.toLocaleLowerCase();
    const s = by.get(key) || { supplier: r.supplier, count: 0, days: 0, late: 0 };
    const days = daysBetween(r.due, r.paid);
    s.count += 1;
    s.days += days;
    if (days > 0) s.late += 1;
    by.set(key, s);
    count += 1;
  }
  const suppliers = [...by.values()].map(({ days, ...s }) => ({ ...s, average: Math.round((days / s.count) * 10) / 10 }));
  return { suppliers: suppliers.sort((a, b) => b.average - a.average || b.count - a.count), count, left };
}

// Invoiced and paid on the budget lines, in `currency`: each PO's invoices shared over its lines as the PO is
// (`allocate(fact)`, lib/budget-book.js), for the lines of fiscal year `fy`; `facts`: the POs counted. An invoice that
// can't be placed on a line is counted in `unmatched`, never dropped: without a PO number, of a PO PO Boost does not
// know, of a PO on no budget line or on lines of another year only, or in another currency.
export function budgetInvoices({ rows, facts, allocate, fy, today, currency = 'EUR' }) {
  const lines = new Map();
  const totals = { invoiced: 0, paid: 0, count: 0 };
  const unmatched = { noPo: [], unknownPo: [], noLine: [], otherYear: [], currency: [] };
  const byNumber = new Map();
  for (const f of facts) {
    const n = String(f.number || '');
    if (n) byNumber.set(n, byNumber.has(n) ? null : f);
  }
  const perPo = new Map();
  for (const r of rows) {
    if (r.currency !== currency || r.amount == null) unmatched.currency.push(r);
    else if (!r.po) unmatched.noPo.push(r);
    else if (!byNumber.get(r.po)) unmatched.unknownPo.push(r);
    else {
      if (!perPo.has(r.po)) perPo.set(r.po, []);
      perPo.get(r.po).push(r);
    }
  }
  for (const [po, invoices] of perPo) {
    const entries = allocate(byNumber.get(po)).entries;
    const all = entries.reduce((n, e) => n + e.counted.share, 0);
    if (!entries.some((e) => e.line) || !(all > 0)) {
      unmatched.noLine.push(...invoices);
      continue;
    }
    const invoiced = invoices.reduce((n, r) => n + r.amount, 0);
    const paid = invoices.reduce((n, r) => n + (r.paid && r.paid <= today ? r.amount : 0), 0);
    let here = false;
    for (const e of entries) {
      if (e.fy !== fy || !e.line) continue;
      here = true;
      const u = lines.get(e.line) || { invoiced: 0, paid: 0 };
      u.invoiced += (invoiced * e.share) / all;
      u.paid += (paid * e.share) / all;
      lines.set(e.line, u);
      totals.invoiced += (invoiced * e.counted.share) / all;
      totals.paid += (paid * e.counted.share) / all;
    }
    if (here) totals.count += invoices.length;
    else unmatched.otherYear.push(...invoices);
  }
  const round = (n) => Math.round(n * 100) / 100;
  for (const u of lines.values()) { u.invoiced = round(u.invoiced); u.paid = round(u.paid); }
  totals.invoiced = round(totals.invoiced);
  totals.paid = round(totals.paid);
  return { lines, totals, unmatched };
}
