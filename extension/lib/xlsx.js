// Excel workbooks (Office Open XML, SpreadsheetML), written from tables without any library: what PO Boost's exports
// and reports save. A table: { name, columns: [{ header, type, width? }], rows: [[value]], total?: [value] }; `type`:
// 'text', 'money' (€, 2 decimals), 'number' (2 or 3 decimals: a quantity), 'int', 'percent' (a share: 0.94 is 94 %),
// 'date' ('YYYY-MM-DD') or 'period' ("2026 Nov": its whole column set as text, so that Excel makes no date of one typed there). Text is written as inline strings, never as formulas. Each sheet: a bold header row kept in view,
// filters on it (unless `filter: false`), columns as wide as their content, and the total row in bold.
import { zip } from './zip.js';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAX_TEXT = 32767;

// What XML 1.0 refuses: control characters but tab, line feed and carriage return; lone surrogates; U+FFFE and U+FFFF.
const INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export const xmlText = (v) => String(v ?? '').replace(INVALID, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Number formats per type (164 and on: PO Boost's own), and the styles: 0 default, 1 header, then each type plain and bold.
const TYPES = ['text', 'money', 'number', 'int', 'percent', 'date', 'period'];
const FORMAT = { text: 0, money: 164, number: 166, int: 3, percent: 9, date: 165, period: 49 };
const styleOf = (type, bold = false) => 2 + TYPES.indexOf(TYPES.includes(type) ? type : 'text') * 2 + (bold ? 1 : 0);
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}">`
  + '<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/>'
  // A quantity's third decimal shown, when it has one (1.64.1: built-in format 4 showed 2).
  + '<numFmt numFmtId="166" formatCode="#,##0.00#"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF8"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA8BF"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + `<cellXfs count="${2 + TYPES.length * 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
  + TYPES.map((type) => [0, 1].map((bold) => `<xf numFmtId="${FORMAT[type]}" fontId="${bold}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"${bold ? ' applyFont="1"' : ''}/>`).join('')).join('')
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// A, B, … Z, AA, AB…
export function columnName(index) {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// Days since 30 Dec 1899 (Excel's dates), or null when `iso` is not a date.
export function excelDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').slice(0, 10));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(t) ? Math.round(t / 864e5) + 25569 : null;
}

function cellXml(ref, type, value, bold) {
  if (value == null || value === '') return '';
  if (type !== 'text' && type !== 'period') {
    const n = type === 'date' ? excelDate(value) : typeof value === 'number' ? value : null;
    if (n != null && Number.isFinite(n)) return `<c r="${ref}" s="${styleOf(type, bold)}"><v>${n}</v></c>`;
  }
  const text = xmlText(String(value).slice(0, MAX_TEXT));
  const space = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" s="${styleOf(type === 'period' ? type : 'text', bold)}" t="inlineStr"><is><t${space}>${text}</t></is></c>`;
}

// Characters a value takes once shown (an estimate, for column widths).
function shownLength(type, value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'string' && type !== 'date') return Math.max(...value.split('\n').map((l) => l.length));
  if (type === 'money') return Math.trunc(Math.abs(Number(value)) || 0).toLocaleString('en').length + 6;
  if (type === 'number') return Math.trunc(Math.abs(Number(value)) || 0).toLocaleString('en').length + 4;
  if (type === 'date') return 10;
  if (type === 'percent') return 6;
  return Math.max(...String(value).split('\n').map((l) => l.length));
}

function sheetXml(table) {
  const { columns } = table;
  const rows = table.rows || [];
  const last = columnName(Math.max(0, columns.length - 1));
  const widths = columns.map((c, i) => c.width || Math.min(60, Math.max(8, shownLength('text', c.header) + 3,
    ...rows.slice(0, 500).map((r) => shownLength(c.type, r[i]) + 2), table.total ? shownLength(c.type, table.total[i]) + 2 : 0)));
  const row = (r, values, style) => `<row r="${r}">${values.map((v, i) => (style === 'header'
    ? cellXml(`${columnName(i)}${r}`, 'text', v, false).replace(/ s="\d+"/, ' s="1"')
    : cellXml(`${columnName(i)}${r}`, columns[i]?.type || 'text', v, style === 'bold'))).join('')}</row>`;
  const body = [row(1, columns.map((c) => c.header), 'header'), ...rows.map((r, i) => row(i + 2, r, '')),
    ...(table.total ? [row(rows.length + 2, table.total, 'bold')] : [])];
  return `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">`
    + `<dimension ref="A1:${last}${rows.length + 1 + (table.total ? 1 : 0)}"/>`
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${columns[i]?.type === 'period' ? ` style="${styleOf('period')}"` : ''}/>`).join('')}</cols>`
    + `<sheetData>${body.join('')}</sheetData>`
    + (rows.length && table.filter !== false ? `<autoFilter ref="A1:${last}${rows.length + 1}"/>` : '')
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
}

// Sheet names: 31 characters at most, none of : \ / ? * [ ], not starting or ending with an apostrophe, each different.
export function sheetNames(names) {
  const taken = new Set();
  return names.map((name) => {
    const base = String(name ?? '').replace(/[:\\/?*[\]\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Sheet';
    let candidate = base;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base.slice(0, 31 - ` (${n})`.length).trim()} (${n})`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

// The workbook's bytes. `title`: the document's title (its properties); `date`: when it was made.
export async function buildXlsx(tables, { title = '', date = new Date() } = {}) {
  const names = sheetNames(tables.map((t) => t.name));
  const quoted = (name) => `'${name.replace(/'/g, "''")}'`;
  const filters = tables.map((t, i) => (t.rows?.length && t.filter !== false
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlText(quoted(names[i]))}!$A$1:$${columnName(Math.max(0, t.columns.length - 1))}$${t.rows.length + 1}</definedName>`
    : '')).join('');
  const workbook = `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>`
    + names.map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
    + `</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ''}</workbook>`;
  const rels = `${HEAD}<Relationships xmlns="${PKG_REL}">`
    + names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${names.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`;
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
  const root = `${HEAD}<Relationships xmlns="${PKG_REL}">`
    + `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>`
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + `<Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const when = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const core = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" `
    + 'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${xmlText(title)}</dc:title><dc:creator>PO Boost</dc:creator>`
    + `<dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${when}</dcterms:modified></cp:coreProperties>`;
  const app = `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>PO Boost</Application></Properties>`;
  return zip([
    { name: '[Content_Types].xml', data: types },
    { name: '_rels/.rels', data: root },
    { name: 'docProps/core.xml', data: core },
    { name: 'docProps/app.xml', data: app },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/styles.xml', data: STYLES },
    ...tables.map((t, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(t) })),
  ], { date });
}
