// Reading the first sheet of an Excel workbook (.xlsx, Office Open XML), without any library (1.80: the user's budget file):
// its cells as text, row by row, as Excel shows them (shared strings, inline strings, numbers as written). Formulas give
// their last computed value; dates stay numbers (a budget file needs IDs, labels and amounts). Read from the archive's own
// entries (lib/zip.js, each checked and bounded): anything not understood is refused, never guessed.
import { isZip, unzipEntries, zipEntryBytes } from './zip.js';

const MAX_PART = 20 * 1024 * 1024;
const decode = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
// The text of a string item (<si> or <is>): its runs' <t>, phonetic runs (<rPh>) left out.
const itemText = (xml) => [...String(xml).replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join('');

// A cell reference's column (from 0): "B12" → 1.
export function columnIndex(ref) {
  const letters = /^([A-Z]{1,3})\d*$/.exec(String(ref ?? '').toUpperCase())?.[1];
  if (!letters) return -1;
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export const isXlsx = (bytes) => bytes instanceof Uint8Array && isZip(bytes);

// The first sheet's rows ([[text]]), at most `maxRows` rows of `maxCols` cells. Throws when the file is not a workbook.
export async function readXlsxRows(bytes, { maxRows = 5000, maxCols = 60 } = {}) {
  const entries = new Map(unzipEntries(bytes).map((e) => [e.name.replace(/^\/+/, ''), e]));
  const read = async (name) => {
    const e = entries.get(name);
    return e ? new TextDecoder('utf-8').decode(await zipEntryBytes(bytes, e, { max: MAX_PART })) : null;
  };
  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new Error('not an Excel workbook');
  const firstSheet = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook) || /<sheet\b[^>]*\bid="([^"]+)"/.exec(workbook);
  const rels = (await read('xl/_rels/workbook.xml.rels')) || '';
  let target = 'worksheets/sheet1.xml';
  if (firstSheet) {
    for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      const id = /\bId="([^"]+)"/.exec(m[1])?.[1];
      const to = /\bTarget="([^"]+)"/.exec(m[1])?.[1];
      if (id === firstSheet[1] && to) target = to;
    }
  }
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  if (/(^|\/)\.\.(\/|$)/.test(path)) throw new Error('not an Excel workbook');
  const sheet = await read(path);
  if (!sheet) throw new Error('not an Excel workbook');
  const shared = [...((await read('xl/sharedStrings.xml')) || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => itemText(m[1]));
  const rows = [];
  for (const r of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
    if (rows.length >= maxRows) break;
    const cells = [];
    let next = 0;
    for (const c of String(r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = /\br="([^"]+)"/.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      if (col < 0 || col >= maxCols) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] || 'n';
      const inner = c[2] || '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = itemText(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] || '');
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else value = decode(v ?? '');
      while (cells.length < col) cells.push('');
      cells[col] = value.trim();
    }
    rows.push(cells);
  }
  return rows;
}
