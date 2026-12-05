// Saving tables as files (lib/xlsx.js, lib/csv.js), and the Export button pages show: a menu of Excel and, for one
// table, CSV. Files are made in this page and saved by the browser: nothing is sent anywhere.
import { h, icon } from './dom.js';
import { rowMenu } from './row-menu.js';
import { toast } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import { buildXlsx, XLSX_TYPE } from '../lib/xlsx.js';
import { buildCsv, csvFormatOf, CSV_TYPE } from '../lib/csv.js';
import { exportFileName } from '../lib/backup.js';

export function downloadBlob(fileName, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: fileName, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Saves `tables` as `format`: 'xlsx' (one sheet each) or 'csv' (the first table), named `name` and today's date.
// `settings.csvSeparator`: Settings' choice ('auto': the language's). Returns the file's name.
export async function saveTables({ name, tables, format = 'xlsx', settings = {}, title = name }) {
  let fileName;
  if (format === 'csv') {
    fileName = exportFileName(name, new Date(), 'csv');
    downloadBlob(fileName, new Blob([buildCsv(tables[0], csvFormatOf(getLanguage(), settings.csvSeparator))], { type: CSV_TYPE }));
  } else {
    fileName = exportFileName(name, new Date(), 'xlsx');
    downloadBlob(fileName, new Blob([await buildXlsx(tables, { title })], { type: XLSX_TYPE }));
  }
  toast(t('ex.saved', { name: fileName }));
  return fileName;
}

// An Export button. `build()`: { name, tables, title? } when a format is chosen, or null when there is nothing to save
// (it says so). `csv`: false when what is saved holds several tables.
// `iconOnly`: the button shows its icon, its name on hover and for screen readers.
export function exportButton(ctx, { build, testId = 'export', csv = true, label = t('ex.export'), iconOnly = false }) {
  const run = async (format) => {
    try {
      const what = await build();
      if (!what?.tables?.length || what.tables.every((tb) => !tb.rows?.length)) {
        toast(t('ex.nothing'), 'info');
        return;
      }
      await saveTables({ ...what, format, settings: ctx.settings });
    } catch (err) {
      toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000);
    }
  };
  const btn = rowMenu({
    label, testId,
    items: () => [
      { id: 'xlsx', iconName: 'fileText', label: t('ex.xlsx'), onSelect: () => run('xlsx') },
      csv ? { id: 'csv', iconName: 'file', label: t('ex.csv'), onSelect: () => run('csv') } : null,
    ],
  });
  btn.className = `btn no-print${iconOnly ? ' icon-only' : ''}`;
  if (iconOnly) {
    btn.title = label;
    btn.replaceChildren(icon('download', { size: 16 }));
  } else {
    btn.removeAttribute('title');
    btn.replaceChildren(icon('download', { size: 16 }), h('span', null, label));
  }
  return btn;
}
