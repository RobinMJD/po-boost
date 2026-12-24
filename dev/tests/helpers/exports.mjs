// What an exported file holds, counted: the rows of each sheet of an Excel file, or of a CSV file, its headings and its
// Total row left out.
import { readFile } from 'node:fs/promises';
import { unzip } from './unzip.mjs';

// The file saved by `act()`.
export async function saved(app, act, timeout = 60000) {
  const [file] = await Promise.all([app.waitForEvent('download', { timeout }), act()]);
  return file;
}

export async function xlsxRows(file) {
  const files = await unzip(new Uint8Array(await readFile(await file.path())));
  const names = [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  return Object.fromEntries(names.map((name, i) => {
    const xml = files[`xl/worksheets/sheet${i + 1}.xml`];
    return [name, (xml.match(/<row /g) || []).length - 1 - (/>Total</.test(xml) ? 1 : 0)];
  }));
}

export async function csvLines(file) {
  const lines = (await readFile(await file.path(), 'utf8')).replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  return /^"?Total/.test(lines.at(-1)) ? lines.slice(0, -1) : lines;
}
export const csvRows = async (file) => (await csvLines(file)).length - 1;
