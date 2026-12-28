// CSV from the same tables as lib/xlsx.js (one table per file), the way a spreadsheet of the reader's language opens it:
// a byte order mark (Excel then reads UTF-8), lines ending in CR LF, the separator and the decimal mark of the language
// (French: ";" and ","; English: "," and "."), dates as YYYY-MM-DD, shares as percentages, amounts with 2 decimals and
// quantities with 2 or 3 (Talentia takes 3).
//   A period (type 'period') that is one month ("2026 Nov") has a no-break space: Excel would make it a date, and show
// "Nov-26". Read back, both spaces are the same.
//   Text a spreadsheet would take for a formula (starting with = + - @, a tab, a carriage return or a line feed) gets an
// apostrophe first (OWASP, CSV injection): a PO's description comes from Talentia and could hold anything.

export const CSV_TYPE = 'text/csv;charset=utf-8';
export const SEPARATORS = Object.freeze({ comma: ',', semicolon: ';', tab: '\t' });

// The separator and decimal mark for `lang`, or the separator chosen in Settings (`choice`: 'auto' or a SEPARATORS key).
export function csvFormatOf(lang, choice = 'auto') {
  const decimal = lang === 'fr' ? ',' : '.';
  const separator = SEPARATORS[choice] || (decimal === ',' ? ';' : ',');
  return { separator, decimal };
}

// Also when = + - @ only follows spaces, invisible characters or quotes (1.64.4): LibreOffice and Google Sheets evaluate
// " =1+1", and a quoted cell ("=…") loses its quotes when a spreadsheet reads it. A line feed first too (1.64.4): text
// written here has its CR turned into LF before it is guarded.
const FORMULA = /^(?:[\t\r\n]|[\s\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff"']*[=+\-@])/;
export const guardFormula = (text) => (FORMULA.test(text) ? `'${text}` : text);

function valueText(type, value, decimal) {
  if (value == null || value === '') return '';
  const n = typeof value === 'number' ? value : null;
  if (n != null && Number.isFinite(n)) {
    if (type === 'money') return n.toFixed(2).replace('.', decimal);
    // A quantity's third decimal kept (1.64.1: 2.125 was written 2.13).
    if (type === 'number') return n.toFixed(3).replace(/0$/, '').replace('.', decimal);
    if (type === 'int') return String(Math.round(n));
    if (type === 'percent') return `${(Math.round(n * 1000) / 10).toFixed(1).replace('.', decimal)}%`;
  }
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? String(value).slice(0, 10) : guardFormula(String(value));
  const text = guardFormula(String(value).replace(/\r\n?/g, '\n'));
  return type === 'period' ? text.replace(/^(20\d{2}) ([A-Z][a-z]{2})$/, '$1\u00a0$2') : text;
}

// A cell as CSV writes it: in quotes (inner ones doubled) when it holds the separator, a quote, a line break, or spaces
// at either end.
export function quote(text, separator) {
  return text.includes(separator) || /["\n\r]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildCsv(table, { separator = ',', decimal = '.' } = {}) {
  const types = table.columns.map((c) => c.type || 'text');
  const line = (values, header = false) => values.map((v, i) => quote(header ? guardFormula(String(v ?? '')) : valueText(types[i], v, decimal), separator)).join(separator);
  const lines = [line(table.columns.map((c) => c.header), true), ...(table.rows || []).map((r) => line(r)), ...(table.total ? [line(table.total)] : [])];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
