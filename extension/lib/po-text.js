// A PO as text, for the clipboard: a summary to paste in an e-mail or a chat, and a row (with its header) to paste in a
// spreadsheet. `order`: a Talentia list row (lib/talentia/engde.js normalizeOrderRow); `status`: its progress as shown.
import { t, getLanguage } from './i18n.js';
import { displayMoney, displayDate } from './format.js';
import { guardFormula, quote } from './csv.js';

const day = (v) => String(v || '').slice(0, 10);
const oneLine = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();

export function poSummary(order, { status = '', lang = getLanguage() } = {}) {
  const line = (label, value) => (value ? t('cp.line', { label, value }) : null);
  const money = (n) => displayMoney(n, lang);
  const pct = order.amount > 0 ? Math.round((order.received / order.amount) * 100) : 0;
  const amounts = [money(order.amount), order.received > 0 ? t('cp.receivedPart', { amount: money(order.received), pct }) : null].filter(Boolean).join(' · ');
  return [
    t('cp.title', { po: order.number, description: oneLine(order.description) }),
    line(t('f.supplier'), [oneLine(order.supplierName), order.supplierCode ? `(${order.supplierCode})` : ''].filter(Boolean).join(' ')),
    line(t('cp.amount'), amounts),
    line(t('or.col.status'), oneLine(status || order.statusLabel)),
    line(t('f.department'), order.department),
    line(t('f.nature'), order.nature),
    line(t('f.poDate'), order.date ? displayDate(day(order.date), lang) : ''),
    line(t('f.requester'), order.requester || order.createdBy),
  ].filter(Boolean).join('\n');
}

// Tab-separated, one header line and one line per PO: a spreadsheet splits it into columns. Amounts with the
// decimal separator of the reader's language, dates as YYYY-MM-DD. Text a spreadsheet would take for a formula gets an
// apostrophe first, as in CSV files (1.64.1, lib/csv.js guardFormula: a PO's description could hold anything). A cell
// holding a quote is quoted the CSV way (1.64.4): a spreadsheet reads a pasted cell starting with a quote as quoted, so
// `"=HYPERLINK(…)"` lost its quotes and became a formula; quoted, every cell reads back exactly as written.
export function poTable(orders, { status = () => '', lang = getLanguage() } = {}) {
  const num = (n) => (Number(n) || 0).toFixed(2).replace('.', lang === 'fr' ? ',' : '.');
  const text = (v) => quote(guardFormula(oneLine(v)), '\t');
  const columns = [
    [t('or.col.number'), (o) => o.number], [t('or.col.description'), (o) => o.description], [t('cp.supplierCode'), (o) => o.supplierCode],
    [t('f.supplier'), (o) => o.supplierName], [t('f.department'), (o) => o.department], [t('f.nature'), (o) => o.nature],
    [t('f.poDate'), (o) => day(o.date)], [t('cp.amount'), (o) => o.amount, num], [t('rc.received'), (o) => o.received, num],
    [t('rc.invoiced'), (o) => o.invoiced, num], [t('or.col.status'), (o) => status(o) || o.statusLabel], [t('f.requester'), (o) => o.requester || o.createdBy],
  ];
  return [columns.map(([name]) => text(name)), ...orders.map((o) => columns.map(([, get, as = text]) => as(get(o))))].map((cells) => cells.join('\t')).join('\n');
}
