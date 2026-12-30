// VDoc's table of invoices read for their payment (1.98, optional vdoc.invoices.payments): one row per invoice, what
// each one is on a given day, and the figures made of them. Pure: no network, no storage.
import { decodeEntities, stripTags } from '../talentia/parse.js';
import { vdocInvoicePath, hasColumns } from './parse.js';

// "Due soon": due within this many days.
export const DUE_SOON_DAYS = 14;
// Rows kept in this browser, the latest fiscal years first.
const MAX_YEARS = 3;
const MAX_ROWS = 5000;
const REQUIRED = ['supplierColumn', 'amountColumn', 'currencyColumn', 'dueDateColumn', 'paymentDateColumn', 'fiscalYearColumn'];

const cellText = (v) => stripTags(String(v ?? '')).slice(0, 200);

// "1 234,56", "1,234.56", "1.234.567", "1,234" or "(12.50)": with both marks the last one is the decimal one; a mark
// given more than once, or once between 1 to 3 digits and exactly 3, separates thousands. A JSON number is kept as it
// is. Null when it is not a number.
export function paymentNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = cellText(raw).replace(/[\s\u00a0\u202f']|€|\$|£|[A-Za-z]{3}/g, '');
  const negative = /^\(.*\)$/.test(s) || s.startsWith('-') || s.endsWith('-');
  s = s.replace(/^[(-]+|[)-]+$/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const mark = s[last];
  const thousands = /^[1-9]\d{0,2}[.,]\d{3}$/.test(s);
  const decimal = last >= 0 && !thousands && (s.includes(mark === ',' ? '.' : ',') || s.indexOf(mark) === last) ? last : s.length;
  const n = Number(`${s.slice(0, decimal).replace(/[.,]/g, '')}.${s.slice(decimal + 1) || 0}`);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

// The table's dates (dd/MM/yyyy, yyyy-MM-dd or dd.MM.yyyy) as yyyy-MM-dd; null when empty or not one. `slashes`: false
// when the table's slashed dates are month first, so none of them is read as day first.
export function paymentDate(raw, { slashes = true } = {}) {
  const s = cellText(raw);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(s);
  const m = iso ? [s, iso[3], iso[2], iso[1]] : new RegExp(`^(\\d{1,2})([${slashes ? '/' : ''}.])(\\d{1,2})\\2(\\d{4})(?!\\d)`).exec(s)?.filter((_, i) => i !== 2);
  if (!m) return null;
  const out = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const day = new Date(`${out}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === out ? out : null;
}

const noDate = (raw) => /^[\s\-–—]*$/.test(cellText(raw));
// A slashed date only a month-first reading makes a day of ("11/15/2026").
const monthFirst = (raw) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/\d{4}/.exec(cellText(raw));
  return !!m && Number(m[1]) <= 12 && Number(m[2]) > 12;
};

// The table's answer as invoices, `source` being the settings' vdoc.invoices; null when it is not that table, or lacks
// a column the settings name (every invoice would then read as not paid). `partial` ({ got, total }) when the table says
// it has more rows than it gave.
export function parsePaymentRows(json, { linkColumn, poColumn, payments: columns }, origin) {
  let data;
  try { data = JSON.parse(json); } catch { return null; }
  if (!data || data.error || !Array.isArray(data.rows) || !columns) return null;
  const rows = data.rows.filter((r) => r && typeof r === 'object');
  if (!hasColumns({ rows, definition: data.definition }, [poColumn, linkColumn, ...REQUIRED.map((k) => columns[k])])) return null;
  const seen = new Map();
  const out = [];
  const slashes = !rows.some((r) => monthFirst(r[columns.dueDateColumn]) || monthFirst(r[columns.paymentDateColumn]));
  for (const r of rows) {
    const po = cellText(r[poColumn]);
    const type = columns.typeColumn ? cellText(r[columns.typeColumn]) : '';
    const amount = paymentNumber(r[columns.amountColumn]);
    // A negative amount, or a type the settings name, is a credit note: subtracted, and never one to pay.
    const credit = amount < 0 || (columns.creditNoteTypes || []).some((c) => c.toLocaleLowerCase() === type.toLocaleLowerCase());
    const row = {
      po: /^\d+$/.test(po) ? po : '',
      number: decodeEntities(cellText(r[linkColumn])),
      path: vdocInvoicePath(r[linkColumn], origin),
      supplier: cellText(r[columns.supplierColumn]),
      amount: credit && amount != null ? -Math.abs(amount) : amount,
      currency: cellText(r[columns.currencyColumn]).toUpperCase(),
      due: paymentDate(r[columns.dueDateColumn], { slashes }),
      paid: paymentDate(r[columns.paymentDateColumn], { slashes }),
      fy: cellText(r[columns.fiscalYearColumn]),
      type,
      entity: columns.entityColumn ? decodeEntities(cellText(r[columns.entityColumn])) : '',
      ...(credit ? { credit: true } : {}),
    };
    if (!row.number && !row.path) continue;
    // A date there that can't be read: not "not paid" nor "no due date".
    if (!row.paid && !noDate(r[columns.paymentDateColumn])) row.paidUnread = true;
    if (!row.due && !noDate(r[columns.dueDateColumn])) row.dueUnread = true;
    // Lines alike in all that is read (one per budget imputation, say) are counted once, so that nothing is counted
    // twice, and marked: an invoice split in equal parts would read the same.
    const id = row.path ? JSON.stringify(row) : null;
    const first = id && seen.get(id);
    if (first) {
      first.repeated = (first.repeated || 1) + 1;
      continue;
    }
    if (id) seen.set(id, row);
    out.push(row);
  }
  const total = Number(data.numberOfRows ?? data.definition?.numberOfRows);
  if (total > data.rows.length) out.partial = { got: data.rows.length, total };
  return out;
}

// The companies each PO number is used in, of the POs given as "company|number" keys.
export function companiesByPo(keys) {
  const out = new Map();
  for (const key of keys) {
    const at = String(key).indexOf('|');
    if (at < 0) continue;
    const number = String(key).slice(at + 1);
    if (!out.has(number)) out.set(number, new Set());
    out.get(number).add(String(key).slice(0, at));
  }
  return out;
}

// Whether an invoice with the PO number of `company`'s PO is that PO's: 'yes', 'no' (its entity, "999100 - ACME", names
// another company) or 'unsure' (VDoc does not say which company, and the number is used in more than one).
export function invoiceMatch(row, company, companies) {
  const theirs = String(row.entity || '').split(' - ')[0].trim();
  const mine = String(company || '').trim();
  if (/^\d+$/.test(theirs) && /^\d+$/.test(mine)) return Number(theirs) === Number(mine) ? 'yes' : 'no';
  return (companies?.get(row.po)?.size || 0) > 1 ? 'unsure' : 'yes';
}

// What was read kept with what was read before: a read replaces the fiscal years it has and keeps the others (the table
// holds the current year only). `table` names the table, another one starting over. A `partial` read replaces nothing:
// the rows it did not give stay, as read before. Everything read now is kept; the limits drop only older years.
export function mergePayments(saved, rows, at, table, { partial = false } = {}) {
  const years = new Map(Object.entries(saved?.table === table ? saved.years || {} : {}));
  years.delete('');
  const read = new Map();
  for (const row of rows) {
    if (!read.has(row.fy)) read.set(row.fy, []);
    read.get(row.fy).push(row);
  }
  for (const [fy, list] of read) years.set(fy, { at, rows: partial ? [...list, ...notGiven(years.get(fy), list)] : list });
  const latest = [...years].sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }));
  let count = read.size;
  let room = MAX_ROWS - rows.length;
  const kept = latest.filter(([fy, y]) => {
    if (read.has(fy)) return true;
    if (count >= MAX_YEARS || y.rows.length > room) return false;
    count += 1;
    room -= y.rows.length;
    return true;
  });
  return { table, readAt: at, years: Object.fromEntries(kept.map(([fy, y]) => [fy, { at: y.at, rows: y.rows }])) };
}

// The rows of a year read before that this read did not give again, each with when it was last read. A row read now that
// is new for its invoice replaces the one old row it matches by amount or due date (a correction). When which it
// replaces can't be told, the invoice is kept as read now: never both versions. Of one PO, company and kind, two rows
// with VDoc's same link are one invoice, whatever its number (it may be corrected); with two links, two invoices; when
// one of them has no link, its number tells.
function notGiven(year, rows) {
  const old = year?.rows || [];
  const key = (r, link) => JSON.stringify([link, link ? r.path : r.number || r.path, r.po, r.entity || '', isCredit(r)]);
  const index = (list) => {
    const by = new Map();
    const add = (k, r) => (by.has(k) ? by.get(k).push(r) : by.set(k, [r]));
    for (const r of list) {
      if (r.path) add(key(r, true), r);
      add(key(r, false), r);
    }
    return by;
  };
  const sameLink = (by, r) => (r.path && by.get(key(r, true))) || [];
  const sameNumber = (by, r) => (by.get(key(r, false)) || []).filter((x) => !x.path || !r.path);
  const now = index(rows);
  const before = index(old);
  const left = new Set(old);
  const fresh = new Set(rows);
  // Given again as it was, one for one: the same link first, then those without one alike.
  for (const same of [sameLink, (by, r) => sameNumber(by, r).filter((x) => x.path === r.path), sameNumber]) {
    for (const r of left) {
      const x = same(now, r).find((y) => fresh.has(y) && y.amount === r.amount && y.due === r.due);
      if (x) { left.delete(r); fresh.delete(x); }
    }
  }
  for (const x of fresh) {
    const linked = sameLink(before, x).filter((r) => left.has(r));
    const like = (linked.length ? linked : sameNumber(before, x)).filter((r) => left.has(r) && (r.amount === x.amount || r.due === x.due));
    if (like.length === 1) { left.delete(like[0]); fresh.delete(x); }
  }
  return [...left].filter((r) => ![...sameLink(now, r), ...sameNumber(now, r)].some((x) => fresh.has(x)))
    .map((r) => ({ ...r, at: r.at ?? year.at }));
}

// The kept invoices, each with when it was last read (`readAt`) and `stale` when the last read did not have it.
export function savedRows(saved) {
  return Object.values(saved?.years || {}).flatMap((y) => (y.rows || []).map((r) => {
    const readAt = r.at ?? y.at;
    const { at: _at, ...row } = r;
    return { ...row, readAt, stale: readAt !== saved.readAt };
  }));
}

const isCredit = (row) => row.credit || row.amount < 0;

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// What an invoice is on `today` (yyyy-MM-dd): 'paid' (on `day`), 'paymentDated' (a payment date to come), 'credit' (a
// credit note not paid or set off, never due), 'overdue' (by `days`), 'due' (`day`, in `days`), 'noDue' (no due date,
// not paid), 'unknown' (VDoc's list no longer has its year, so it may have been paid since), or 'paidUnread' /
// 'dueUnread' (that date can't be read).
export function invoiceState(row, today) {
  if (row.paid) return { kind: row.paid <= today ? 'paid' : 'paymentDated', day: row.paid };
  if (isCredit(row)) return { kind: 'credit', day: row.due || null };
  if (row.paidUnread) return { kind: 'paidUnread', day: row.due || null };
  if (row.stale) return { kind: 'unknown', day: row.due || null };
  if (row.dueUnread) return { kind: 'dueUnread' };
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
    // Whether these are paid, or due, can't be told: said, so they don't just vanish from the lists.
    unknown: withState.filter((x) => ['unknown', 'paidUnread', 'dueUnread'].includes(x.state.kind)).sort(byDue),
  };
}

// Payment dates compared with due dates, by supplier: { suppliers: [{ supplier, count, average, late }], count, left }.
// `average`: days paid after the due date (negative: before). `left`: invoices without both dates (not paid yet, no due
// date, or a date that can't be read or a payment no longer known), or paid later on.
export function supplierDelays(rows, today) {
  const by = new Map();
  let left = 0;
  let count = 0;
  for (const r of rows) {
    if (isCredit(r)) continue;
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

// An invoice's fiscal year as budgets name it (its first calendar year), `fyStart` being the first month of theirs:
// "2026" for a January year, "2026/27" or "2026-2027" for another. Null when it can't be told (a single year of a year
// spanning two may name either).
export function invoiceYear(value, fyStart = 1) {
  const s = String(value || '');
  const pair = /(?<!\d)(20\d{2})\s*[/\-–]\s*(?:20)?(\d{2})(?!\d)/.exec(s);
  if (pair) return fyStart > 1 && Number(pair[2]) === (Number(pair[1]) + 1) % 100 ? Number(pair[1]) : null;
  const numbers = s.match(/\d+/g);
  return fyStart === 1 && numbers?.length === 1 && /^20\d{2}$/.test(numbers[0]) ? Number(numbers[0]) : null;
}

// Invoiced and paid on the budget lines, in `currency`, for the lines of fiscal year `fy`; `facts`: the POs counted.
// Each invoice is shared as its PO is (`allocate(fact)`, lib/budget-book.js) over the PO's entries of the invoice's own
// fiscal year, or over all of them when it has none. An invoice that can't be placed on a line is counted in
// `unmatched`, never dropped: without a readable amount or a PO number, of a PO PO Boost does not know, of a PO on no
// budget line or on lines of another year only, or in another currency.
export function budgetInvoices({ rows, facts, allocate, fy, fyStart = 1, today, currency = 'EUR', companies }) {
  const lines = new Map();
  const totals = { invoiced: 0, paid: 0, unknown: 0, count: 0, repeated: 0 };
  const unmatched = { noPo: [], unknownPo: [], twoCompanies: [], noLine: [], otherYear: [], currency: [], amount: [] };
  const byNumber = new Map();
  for (const f of facts) {
    const n = String(f.number || '');
    if (!n) continue;
    if (!byNumber.has(n)) byNumber.set(n, []);
    byNumber.get(n).push(f);
  }
  const used = companies || companiesByPo(facts.map((f) => `${f.company || ''}|${f.number || ''}`));
  const perPo = new Map();
  for (const r of rows) {
    if (r.amount == null) unmatched.amount.push(r);
    else if (r.currency !== currency) unmatched.currency.push(r);
    else if (!r.po) unmatched.noPo.push(r);
    else {
      const found = (byNumber.get(r.po) || []).map((f) => [f, invoiceMatch(r, f.company, used)]);
      const sure = found.filter(([, how]) => how === 'yes');
      if (sure.length === 1) {
        if (!perPo.has(sure[0][0])) perPo.set(sure[0][0], []);
        perPo.get(sure[0][0]).push(r);
      } else if (sure.length || found.some(([, how]) => how === 'unsure')) unmatched.twoCompanies.push(r);
      else unmatched.unknownPo.push(r);
    }
  }
  const round = (n) => Math.round(n * 100) / 100;
  for (const [fact, invoices] of perPo) {
    const entries = allocate(fact).entries;
    for (const r of invoices) {
      const year = invoiceYear(r.fy, fyStart);
      const own = year == null ? [] : entries.filter((e) => e.fy === year);
      const over = own.length ? own : entries;
      const all = over.reduce((n, e) => n + e.counted.share, 0);
      if (!(all > 0)) {
        unmatched.noLine.push(r);
        continue;
      }
      // What is on no line, or on lines of another year, is listed, so that placed and listed make the whole invoice.
      const listed = (list, which) => {
        const share = over.filter(which).reduce((n, e) => n + e.counted.share, 0) / all;
        if (share > 1e-6) list.push(share > 1 - 1e-6 ? r : { ...r, amount: round(r.amount * share), of: r });
      };
      listed(unmatched.noLine, (e) => !e.line);
      listed(unmatched.otherYear, (e) => e.line && e.fy !== fy);
      const here = over.filter((e) => e.fy === fy && e.line);
      if (!here.length) continue;
      const paid = r.paid && r.paid <= today ? r.amount : 0;
      // Not paid at the last read that had its year, or paid on a date that can't be read: not known.
      const unknown = !r.paid && !isCredit(r) && (r.stale || r.paidUnread) ? r.amount : 0;
      for (const e of here) {
        const u = lines.get(e.line) || { invoiced: 0, paid: 0, unknown: 0 };
        u.invoiced += (r.amount * e.share) / all;
        u.paid += (paid * e.share) / all;
        u.unknown += (unknown * e.share) / all;
        lines.set(e.line, u);
        totals.invoiced += (r.amount * e.counted.share) / all;
        totals.paid += (paid * e.counted.share) / all;
        totals.unknown += (unknown * e.counted.share) / all;
      }
      totals.count += 1;
      if (r.repeated) totals.repeated += 1;
    }
  }
  for (const u of [...lines.values(), totals]) { u.invoiced = round(u.invoiced); u.paid = round(u.paid); u.unknown = round(u.unknown); }
  // VDoc's list was never read for `fy`: nothing is known of what was invoiced or paid in it (not 0).
  const years = new Set(rows.map((r) => invoiceYear(r.fy, fyStart)));
  const notRead = !years.has(fy) && (!rows.length || [...years].some((y) => y != null));
  return { lines, totals, unmatched, notRead };
}
