// The user's budget files (1.93), without UI: budget lines, and budget IDs with their POs, read from a CSV or Excel file; what
// importing would change, said before anything is saved; and the same two files written back.
//   - Reading: any sheet of a workbook, or CSV text; each row keeps its own number in the file; the row of the headings is
//     found among the first ones (a file may start with a title), and can be changed.
//   - Lines: the columns chosen (`mapping`), only some cost centres when asked. An empty cell never erases what a line has; a
//     line the file does not name stays; the same ID twice: its amounts are added, and it is said.
//   - Links: a budget ID and a PO number per row; the PO's company as given, or found by its number in Talentia's lists.
import { isXlsx, readXlsxSheet } from './xlsx-read.js';
import { amountOf, lineRefOf } from './budget-ledger.js';
import { BOOK_LIMITS, bookOf, bookLineOf, linksOf, partsOf, idKey, cleanText } from './budget-book.js';
import { isPoKey, poKey } from './po-key.js';
import { templateMapping } from './budget-templates.js';
import { decodeBytes, detectEncoding, hasUnreadable } from './text-encoding.js';

export const FILE_LIMITS = Object.freeze({ rows: 25000, cols: 200, bytes: 10 * 1024 * 1024, headerRows: 20 });

const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

// ---------------------------------------------------------------- reading a file

export const SEPARATORS = Object.freeze([';', ',', '\t', '|']);

// Rows cut at `sep`: quoted cells with doubled quotes and line breaks.
function cutRows(s, sep, maxRows, maxCols) {
  const rows = [];
  let n = 0;
  let row = [];
  let cell = '';
  let quoted = false;
  let more = false;
  const endRow = () => {
    n += 1;
    if (row.length < maxCols) row.push(cell);
    const cells = row.map((x) => x.trim());
    row = [];
    cell = '';
    if (!cells.some(Boolean)) return;
    if (rows.length >= maxRows) more = true;
    else rows.push({ n, cells });
  };
  for (let i = 0; i < s.length && !more; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { if (row.length < maxCols) row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      endRow();
    } else cell += c;
  }
  if (cell || row.length) endRow();
  return { rows, more };
}

// The separator most of the first rows have as many of. "," and "|" must be seen somewhere else than between two digits:
// there they are a decimal mark, or part of a PO's key. `unsure`: two fit as well, or one is in a row or so only.
function separatorOf(s) {
  const cut = s.length > 65536;
  const head = s.slice(0, 65536);
  const fits = [';', '\t', ',', '|'].map((sep) => {
    const rows = cutRows(head, sep, 30, FILE_LIMITS.cols).rows;
    if (cut && rows.length > 1 && rows.length < 30) rows.pop();
    const counts = new Map();
    for (const r of rows) if (r.cells.length > 1) counts.set(r.cells.length, (counts.get(r.cells.length) || 0) + 1);
    const [width, times] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] || [0, 0];
    const plain = sep === ';' || sep === '\t' || rows.some((r) => r.cells.length > 1 && r.cells.some((c, i) => i && !(/\d$/.test(r.cells[i - 1]) && /^\d/.test(c))));
    return { sep, width, times, plain, ok: plain && times > 0 && (times > 1 || times * 2 >= rows.length || width > 2) };
  });
  const [best, next] = fits.filter((f) => f.ok).sort((a, b) => b.times - a.times || b.width - a.width);
  if (!best) return { separator: ';', unsure: fits.some((f) => f.plain && f.times > 0) };
  return { separator: best.sep, unsure: !!next && next.times === best.times && next.width === best.width };
}

// A CSV's rows, each with its number ([{ n, cells }]; empty rows left out, but counted), and the separator used: the one
// given, else the one Excel's first line "sep=;" names (not a row), else the one found (separatorOf).
export function parseCsvRows(input, { separator = null, maxRows = FILE_LIMITS.rows, maxCols = FILE_LIMITS.cols } = {}) {
  let s = String(input ?? '').replace(/^\ufeff/, '');
  const named = /^"?sep=([^"\r\n])"?[;,\t| ]*(\r\n|\n|\r|$)/i.exec(s);
  if (named) s = s.slice(named[0].length);
  const found = separator || named ? { separator: separator || named[1], unsure: false } : separatorOf(s);
  return { ...cutRows(s, found.separator, maxRows, maxCols), ...found };
}

// A file's rows: { sheets, sheet, rows: [{ n, cells }], more, csv }. `encoding`, `separator`: chosen by the user for a CSV
// file, else found. `csv` (CSV only): { encoding, separator, bad: unreadable characters, unsure: null | what to check }.
// Throws { code: 'tooLarge' | 'unreadable' }.
export async function readBudgetRows(bytes, { sheet = 0, encoding = null, separator = null } = {}) {
  const refuse = (code) => Object.assign(new Error(code), { code });
  if (!(bytes instanceof Uint8Array) || bytes.length > FILE_LIMITS.bytes) throw refuse('tooLarge');
  let out;
  try {
    if (isXlsx(bytes)) out = await readXlsxSheet(bytes, { sheet, maxRows: FILE_LIMITS.rows, maxCols: FILE_LIMITS.cols });
    else {
      const read = encoding ? { encoding, sure: true } : detectEncoding(bytes);
      const s = decodeBytes(bytes, read.encoding);
      if (!encoding && /\u0000/.test(s.slice(0, 2000))) throw new Error('binary');
      const got = parseCsvRows(s, { separator });
      const bad = hasUnreadable(s);
      const unsure = bad ? 'unreadable' : !read.sure ? 'encoding' : got.unsure ? 'separator' : null;
      out = { sheets: [], sheet: 0, rows: got.rows, more: got.more, csv: { encoding: read.encoding, separator: got.separator, bad, unsure } };
    }
  } catch {
    throw refuse('unreadable');
  }
  const rows = out.rows.map(({ n, cells }) => ({ n, cells: Array.from(cells, (x) => x ?? '') })).filter((r) => r.cells.some((c) => c !== ''));
  // A choice by hand that gives nothing is shown as it is, to be changed back.
  if (!rows.length && out.sheets.length < 2 && !encoding && !separator) throw refuse('unreadable');
  return { ...out, rows };
}

const isText = (c) => c !== '' && /[^\d\s.,%€()+-]/.test(c);
// Which row holds the headings (an index in `rows`): among the first ones, the first with nearly as many texts as the one
// that has most.
export function headerIndexOf(rows) {
  const counts = rows.slice(0, FILE_LIMITS.headerRows).map((r) => new Set(r.cells.filter(isText)).size);
  const most = Math.max(0, ...counts);
  const i = counts.findIndex((c) => c > 0 && c >= most * 0.7);
  return Math.max(0, i);
}

const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
// The table under the heading row `header`: its columns' names (an empty one: the column's letter; a name used twice: with
// its letter), and its rows.
export function tableFrom(rows, header = headerIndexOf(rows)) {
  const body = rows.slice(header + 1);
  const head = rows[header]?.cells || [];
  const width = Math.max(head.length, ...body.slice(0, 2000).map((r) => r.cells.length), 0);
  const names = Array.from({ length: width }, (_, i) => cleanText(head[i], 80));
  return {
    headers: names.map((n, i) => (!n ? letter(i) : names.indexOf(n) !== names.lastIndexOf(n) ? `${n} (${letter(i)})` : n)),
    rows: body.map((r) => ({ n: r.n, cells: Array.from({ length: width }, (_, i) => String(r.cells[i] ?? '').trim()) })),
  };
}

const figuresOf = (cell) => String(cell ?? '').replace(/[^\d.,]/g, '');
// "800,000" or "1.500": a thousands separator or a decimal one, the cell alone does not say.
const eitherWay = (cell) => /^[1-9]\d{0,2}[.,]\d{3}$/.test(figuresOf(cell));

// The decimal separator of a file's amounts, from the cells that show it: { decimal, unsure }. `unsure`: a cell that could be
// read either way when no other settles it (or they disagree): then "800,000" is 800 thousand, and so is "800.000"; a number of
// a workbook has no such last zeros, so "1.234" alone is not.
export function decimalIn(cells) {
  const votes = { ',': 0, '.': 0 };
  const either = [];
  for (const cell of cells) {
    if (amountIn(cell).value == null || /\de[+-]?\d/i.test(cell)) continue;
    const s = figuresOf(cell);
    const [commas, dots] = [s.split(',').length - 1, s.split('.').length - 1];
    if (!commas && !dots) continue;
    if (eitherWay(cell)) either.push(cell);
    else if (commas && dots) votes[s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.'] += 1;
    else if (commas) votes[commas > 1 ? '.' : ','] += 1;
    else votes[dots > 1 ? ',' : '.'] += 1;
  }
  let decimal = '.';
  if (votes[','] !== votes['.']) decimal = votes[','] > votes['.'] ? ',' : '.';
  else if (!either.some((c) => c.includes(',')) && either.some((c) => figuresOf(c).endsWith('0'))) decimal = ',';
  const settled = !!votes[','] !== !!votes['.'];
  return { decimal, unsure: settled ? null : either[0] ?? null };
}

// An amount as a file writes it (lib/budget-ledger.js amountOf, and Excel's "1.2E6"): { value } or { empty } or { bad }.
// `decimal`: the column's decimal separator (decimalIn), which says what "800,000" is.
export function amountIn(cell, decimal = null) {
  const s = String(cell ?? '').trim();
  if (s === '' || /^[-–—]+$/.test(s)) return { empty: true };
  if (/^-?\d+(\.\d+)?E[+-]?\d+$/i.test(s)) return { value: round(Number(s)) };
  let plain = s.replace(/[$£]/g, '').replace(/\u2212/g, '-');
  if (decimal && eitherWay(plain) && !plain.includes(decimal)) plain = plain.replace(/[.,]/, '');
  const v = amountOf(plain);
  return v == null || Math.abs(v) > BOOK_LIMITS.amount ? { bad: true } : { value: round(v) };
}
const yearIn = (cell) => {
  const y = Number(/(?<!\d)(20\d{2}|2100)(?!\d)/.exec(String(cell ?? ''))?.[1]);
  return y || null;
};

// ---------------------------------------------------------------- which column is what

function picker(table) {
  const names = table.headers.map(fold);
  const share = (i, test) => {
    const cells = table.rows.slice(0, 200).map((r) => r.cells[i]).filter((c) => c !== '');
    return cells.length ? cells.filter(test).length / cells.length : 0;
  };
  const taken = new Set();
  // The column that fits best: its name first, then its cells (`min`: how much is needed).
  return (nameRe, test, { not = null, min = 1, names: named = true } = {}) => {
    let best = null;
    names.forEach((name, i) => {
      if (taken.has(i) || (not && not.test(name))) return;
      const m = nameRe.exec(name);
      const cells = share(i, test);
      if (named && !m) return;
      const s = (m ? 1 + m[0].length / Math.max(1, name.length) : 0) + cells;
      if (s >= min && cells > 0 && (!best || s > best.s + 1e-9)) best = { i, s };
    });
    if (best) taken.add(best.i);
    return best ? best.i : null;
  };
}
const looksId = (v) => /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,59}$/.test(v) && /\d/.test(v);
const looksAmount = (v) => amountIn(v).value != null;
const looksText = (v) => /[A-Za-zÀ-ÿ]/.test(v);
const ID_NAMES = /\b(budget ?(line )?(id|code|ref(erence)?|number|no|n)|id budget|ligne budgetaire|budget line|(id|code|ref(erence)?) (de )?(la )?(ligne|budget)|line id|id|identifiant|code)\b/;
const FORECAST_NAMES = /\b(forecast|fcst|fc|rf ?\d*|reforecast|landing|latest estimate|prevision(s|nel)?|atterrissage|reprevision)\b/;
const YEAR_NAMES = /\b(fiscal year|year|fy|exercice|annee)\b/;

// The columns of a file of budget lines: a filled template's by its headings, else as far as their names and cells say; each
// null when none fits.
export function guessLineMapping(table, ref = lineRefOf(null)) {
  const template = templateMapping(table, 'lines');
  if (template) return template;
  const pick = picker(table);
  const byPattern = ref.pattern ? pick(/$^/, (v) => Boolean(ref.whole?.test(v)), { names: false, min: 0.5 }) : null;
  const id = byPattern ?? pick(ID_NAMES, looksId, { min: 1.3, not: /\b(cost|cout|supplier|fournisseur|company|societe|project|projet|po|commande)\b/ }) ?? null;
  const costCenter = pick(/\b(cost ?cent(er|re)|centre de couts?|cc|cost center code)\b/, (v) => v !== '', { min: 1.2 });
  const year = pick(YEAR_NAMES, (v) => yearIn(v) != null, { min: 1.8 });
  const forecast = pick(FORECAST_NAMES, looksAmount, { min: 1.4 });
  const budget = pick(/\b(budget|montant|amount|total|eur)\b/, looksAmount, { min: 1.4, not: FORECAST_NAMES });
  const name = pick(/\b(name|nom|label|libelle|description|intitule|designation|title|titre)\b/, looksText, { min: 1.4 });
  return { id, name, costCenter, budget, forecast, year };
}

// The columns of a file of budget IDs and POs.
export function guessLinkMapping(table, ref = lineRefOf(null)) {
  const template = templateMapping(table, 'links');
  if (template) return template;
  const pick = picker(table);
  const po = pick(/\b(po( number| no| n)?|purchase order( number)?|order( number)?|n(o|umero)? (de )?(commande|bc|da)|commande|bon de commande|bc)\b/, (v) => poNumberIn(v) != null, { min: 1.5 });
  const byPattern = ref.pattern ? pick(/$^/, (v) => Boolean(ref.whole?.test(v)), { names: false, min: 0.5 }) : null;
  const id = byPattern ?? pick(ID_NAMES, (v) => v !== '', { min: 1.3, not: /\b(company|societe|supplier|fournisseur)\b/ });
  const company = pick(/\b(company|societe|entity|entite|company code|code societe)\b/, (v) => v !== '', { min: 1.4 });
  const share = pick(/%|\b(share|part|pct|percent|pourcentage|repartition|split)\b/, (v) => amountIn(v.replace('%', '')).value != null, { min: 1.4 });
  const year = pick(YEAR_NAMES, (v) => yearIn(v) != null, { min: 1.4 });
  return { id, po, company, share, year };
}

// ---------------------------------------------------------------- budget lines: what the file would change

// The different values of a column and how many rows have each (the cost centres, to keep only some).
export function valuesIn(table, column) {
  const by = new Map();
  if (column == null) return [];
  for (const r of table.rows) {
    const v = cleanText(r.cells[column], BOOK_LIMITS.costCenter);
    if (r.cells.some(Boolean)) by.set(v, (by.get(v) || 0) + 1);
  }
  return [...by].map(([value, count]) => ({ value, count })).sort((a, b) => (a.value === '') - (b.value === '') || a.value.localeCompare(b.value, undefined, { numeric: true }));
}

// Importing `table` into the book: { added, changed, same, skipped, merged, kept, lines }.
//   added    [{ n, line }]: IDs the book does not have
//   changed  [{ n, line, before, changes: [{ field, year?, from, to }] }]
//   same     [{ n, line }]
//   skipped  [{ n, reason, id?, value? }]: 'noId', 'longId', 'costCenter' (not one kept), 'amount' (not a number), 'year', 'full'
//   merged   [{ id, year, rows: [n] }]: the same ID on several rows, amounts added
//   kept     how many lines of the book the file does not name (left as they are)
//   unsure   { value, read }: an amount that could be read another way ("800,000"), or null
//   lines    the book's lines after it
// `fy`: the year the amounts are for, unless a column says it; `costCenters`: a Set of those kept (null: all).
export function planLines(table, mapping, { book, fy, costCenters = null, now = Date.now() } = {}) {
  const current = bookOf(book);
  const out = { added: [], changed: [], same: [], skipped: [], merged: [], kept: 0, lines: [], unsure: null };
  const cell = (r, k) => (mapping[k] == null ? '' : r.cells[mapping[k]]);
  const { decimal, unsure } = decimalIn(table.rows.flatMap((r) => [cell(r, 'budget'), cell(r, 'forecast')]));
  if (unsure) out.unsure = { value: unsure, read: amountIn(unsure, decimal).value };
  const file = new Map();
  for (const r of table.rows) {
    const skip = (reason, more = {}) => out.skipped.push({ n: r.n, reason, ...more });
    const rawId = cleanText(cell(r, 'id'), 400);
    const costCenter = cleanText(cell(r, 'costCenter'), BOOK_LIMITS.costCenter);
    const name = cleanText(cell(r, 'name'), BOOK_LIMITS.name);
    if (costCenters && !costCenters.has(costCenter)) { skip('costCenter', { id: rawId, value: costCenter }); continue; }
    if (!rawId) { skip('noId', { value: name }); continue; }
    if (rawId.length > BOOK_LIMITS.id) { skip('longId', { id: rawId.slice(0, BOOK_LIMITS.id) }); continue; }
    const [budget, forecast] = [amountIn(cell(r, 'budget'), decimal), amountIn(cell(r, 'forecast'), decimal)];
    const bad = budget.bad ? cell(r, 'budget') : forecast.bad ? cell(r, 'forecast') : null;
    if (bad != null) { skip('amount', { id: rawId, value: cleanText(bad, 40) }); continue; }
    let year = fy;
    if (mapping.year != null && cell(r, 'year') !== '') {
      year = yearIn(cell(r, 'year'));
      if (!year) { skip('year', { id: rawId, value: cleanText(cell(r, 'year'), 40) }); continue; }
    }
    const key = idKey(rawId);
    let f = file.get(key);
    if (!f) file.set(key, (f = { n: r.n, id: rawId, name: '', costCenter: '', years: {}, rows: {} }));
    f.name ||= name;
    f.costCenter ||= costCenter;
    const y = (f.years[year] ||= { budget: null, forecast: null });
    if (budget.value != null) y.budget = round((y.budget || 0) + budget.value);
    if (forecast.value != null) y.forecast = round((y.forecast || 0) + forecast.value);
    (f.rows[year] ||= []).push(r.n);
  }
  const next = [...current.lines];
  const at = new Map(next.map((l, i) => [idKey(l.id), i]));
  for (const [key, f] of file) {
    for (const [year, rows] of Object.entries(f.rows)) if (rows.length > 1) out.merged.push({ id: f.id, year: Number(year), rows });
    const i = at.get(key);
    if (i == null) {
      const line = bookLineOf({ ...f, at: now });
      if (next.length >= BOOK_LIMITS.lines) { out.skipped.push({ n: f.n, reason: 'full', id: f.id }); continue; }
      next.push(line);
      out.added.push({ n: f.n, line });
      continue;
    }
    const before = next[i];
    const changes = [];
    const line = { ...before, years: { ...before.years } };
    for (const field of ['name', 'costCenter']) {
      if (!f[field] || f[field] === before[field]) continue;
      changes.push({ field, from: before[field], to: f[field] });
      line[field] = f[field];
    }
    for (const [year, a] of Object.entries(f.years)) {
      const had = before.years[year] || { budget: null, forecast: null };
      const now2 = { ...had };
      for (const field of ['budget', 'forecast']) {
        if (a[field] == null || a[field] === had[field]) continue;
        changes.push({ field, year: Number(year), from: had[field], to: a[field] });
        now2[field] = a[field];
      }
      if (now2.budget != null || now2.forecast != null) line.years[year] = now2;
    }
    if (!changes.length) { out.same.push({ n: f.n, line: before }); continue; }
    next[i] = bookLineOf({ ...line, at: now });
    out.changed.push({ n: f.n, line: next[i], before, changes });
  }
  out.kept = current.lines.filter((l) => !file.has(idKey(l.id))).length;
  out.skipped.sort((a, b) => a.n - b.n);
  out.lines = next;
  return out;
}

// ---------------------------------------------------------------- budget IDs and POs: what the file would change

// A PO number as a file writes it: "90001", "90001.0", "PO 90001", "999001|90001"; null when it is none.
export function poNumberIn(cell) {
  const s = String(cell ?? '').trim();
  const m = /^(?:p\.?o\.?|n[o°º]\.?|#)?\s*(\d{1,12})(?:\.0+)?$/i.exec(s) || /\|(\d{1,12})$/.exec(s);
  return m ? m[1] : null;
}

const sameParts = (a, b) => a.length === b.length && [...a].sort(partOrder).every((p, i) => {
  const q = [...b].sort(partOrder)[i];
  return idKey(p.id) === idKey(q.id) && p.fy === q.fy && Math.abs(p.share - q.share) < 0.0005;
});
const partOrder = (a, b) => idKey(a.id).localeCompare(idKey(b.id)) || (a.fy || 0) - (b.fy || 0);

// Importing `table`'s links: { added, changed, same, skipped, created, unseen, pos }.
//   added / changed / same  [{ n, key, parts, before? }], one per PO
//   skipped  [{ n, reason, id?, po?, value? }]: 'noId', 'longId', 'noPo', 'noCompany' (not in the lists, no company given),
//            'manyCompanies' (the number is several companies'), 'badCompany', 'unknownId' (when lines are not created), 'share', 'year', 'full', 'fullLines',
//            'over' (the PO's shares make more than 100 %), 'noShare' (none given, the others make 100 %), 'parts' (too many lines)
//   created  [{ n, line }]: IDs the book does not have, added with their ID only (`create`)
//   unseen   how many POs are not in the lists PO Boost has read (linked once they are)
//   pos      key → parts, to save
// `companiesOf(number)`: the companies whose lists hold this number; `isSeen(key)`.
export function planLinks(table, mapping, { book, links, companiesOf = () => [], isSeen = () => true, create = true, now = Date.now() } = {}) {
  const current = bookOf(book);
  const have = linksOf(links).pos;
  const known = new Map(current.lines.map((l) => [idKey(l.id), l]));
  const out = { added: [], changed: [], same: [], skipped: [], created: [], unseen: 0, pos: {}, lines: current.lines };
  const cell = (r, k) => (mapping[k] == null ? '' : r.cells[mapping[k]]);
  // Shares written "50" or "0.5": per cent as soon as one is above 1.
  const shareIn = (r) => amountOf(cell(r, 'share').replace('%', ''));
  const shares = mapping.share == null ? [] : table.rows.map(shareIn).filter((v) => v != null);
  const percent = shares.some((v) => v > 1) || table.rows.some((r) => cell(r, 'share').includes('%'));
  const byPo = new Map();
  for (const r of table.rows) {
    const id = cleanText(cell(r, 'id'), 400);
    const po = poNumberIn(cell(r, 'po'));
    const skip = (reason, more = {}) => out.skipped.push({ n: r.n, reason, id, po: po || cleanText(cell(r, 'po'), 40), ...more });
    if (!id) { skip('noId'); continue; }
    if (id.length > BOOK_LIMITS.id) { skip('longId', { id: id.slice(0, BOOK_LIMITS.id) }); continue; }
    if (!po) { skip('noPo'); continue; }
    let company = cleanText(cell(r, 'company'), 60).split(/\s+-\s+|\s/)[0];
    if (!company && /\|/.test(cell(r, 'po'))) company = cell(r, 'po').split('|')[0].trim();
    if (!company) {
      const found = companiesOf(po);
      if (found.length !== 1) { skip(found.length ? 'manyCompanies' : 'noCompany', { value: found.join(', ') }); continue; }
      [company] = found;
    }
    const key = poKey(company, po);
    if (!isPoKey(key)) { skip('badCompany', { value: company }); continue; }
    let share = null;
    if (mapping.share != null && cell(r, 'share') !== '') {
      const v = shareIn(r);
      share = v == null ? null : percent ? v / 100 : v;
      if (share == null || share <= 0 || share > 1.0001) { skip('share', { value: cleanText(cell(r, 'share'), 40) }); continue; }
    }
    let fy = null;
    if (mapping.year != null && cell(r, 'year') !== '') {
      fy = yearIn(cell(r, 'year'));
      if (!fy) { skip('year', { value: cleanText(cell(r, 'year'), 40) }); continue; }
    }
    let line = known.get(idKey(id));
    if (!line) {
      if (!create) { skip('unknownId'); continue; }
      if (out.lines.length >= BOOK_LIMITS.lines) { skip('fullLines'); continue; }
      line = bookLineOf({ id, at: now });
      known.set(idKey(id), line);
      out.lines = [...out.lines, line];
      out.created.push({ n: r.n, line });
    }
    if (!byPo.has(key)) byPo.set(key, { n: r.n, parts: [] });
    const g = byPo.get(key);
    const twice = g.parts.find((p) => idKey(p.id) === idKey(line.id) && p.fy === fy);
    if (twice) { if (share != null) twice.share = (twice.share || 0) + share; continue; }
    g.parts.push({ n: r.n, id: line.id, share, fy });
  }
  let total = Object.keys(have).length;
  const used = new Set();
  for (const [key, g] of byPo) {
    // Shares not given: what the others leave, in equal parts.
    const given = g.parts.reduce((n, p) => n + (p.share || 0), 0);
    const skip = (reason, p = g.parts[0], more = {}) => out.skipped.push({ n: p.n, reason, po: key.split('|')[1], id: p.id, ...more });
    // A little over (33.4 three times): rounding, brought back to 100 %.
    if (given > 1.005) { skip('over', g.parts[0], { value: `${Math.round(given * 1000) / 10} %` }); continue; }
    if (g.parts.length > BOOK_LIMITS.parts) { skip('parts'); continue; }
    const open = g.parts.filter((p) => p.share == null);
    if (given > 0.9995) for (const p of open) skip('noShare', p);
    else for (const p of open) p.share = (1 - given) / open.length;
    const parts = partsOf(g.parts);
    for (const p of parts) used.add(idKey(p.id));
    if (have[key] && sameParts(have[key].parts, parts)) { out.same.push({ n: g.n, key, parts }); continue; }
    if (!have[key]) {
      if (total >= BOOK_LIMITS.links) { out.skipped.push({ n: g.n, reason: 'full', po: key.split('|')[1], id: parts[0].id }); continue; }
      total += 1;
    }
    out.pos[key] = parts;
    if (!isSeen(key)) out.unseen += 1;
    if (have[key]) out.changed.push({ n: g.n, key, parts, before: have[key].parts });
    else out.added.push({ n: g.n, key, parts });
  }
  // An ID only named by POs left out is not created.
  const unused = new Set(out.created.filter((x) => !used.has(idKey(x.line.id))).map((x) => x.line));
  out.created = out.created.filter((x) => !unused.has(x.line));
  out.lines = out.lines.filter((l) => !unused.has(l));
  out.skipped.sort((a, b) => a.n - b.n);
  return out;
}

// ---------------------------------------------------------------- the same files, written

// Budget lines, one row per line and year (`t`: the texts' function).
export function linesTable(book, { t, name }) {
  const rows = [];
  for (const l of bookOf(book).lines) {
    const years = Object.entries(l.years).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [y, a] of years.length ? years : [['', {}]]) rows.push([l.id, l.name, l.costCenter, y, a.budget ?? null, a.forecast ?? null]);
  }
  return {
    name, rows, columns: [['id', 'text'], ['name', 'text'], ['costCenter', 'text'], ['year', 'text'], ['budget', 'money'], ['forecast', 'money']].map(([id, type]) => ({ header: t(`bb.x.${id}`), type })),
  };
}

// The links made by hand, one row per PO and budget line.
export function linksTable(links, { t, name }) {
  const rows = [];
  for (const [key, l] of Object.entries(linksOf(links).pos)) {
    const i = key.lastIndexOf('|');
    for (const p of l.parts) rows.push([p.id, key.slice(0, i), key.slice(i + 1), Math.round(p.share * 1e6) / 1e4, p.fy ? String(p.fy) : '']);
  }
  return {
    name, rows, columns: [['id', 'text'], ['company', 'text'], ['po', 'text'], ['share', 'number'], ['year', 'text']].map(([id, type]) => ({ header: t(`bb.x.${id}`), type })),
  };
}
