// Exporting Purchase orders (1.46): the list as shown, or the POs ticked, saved as Excel or CSV with the columns the
// list shows, or with columns of the user's choice: ticked in the order wanted in the file, the arrows moving them. The
// choice is kept per stage at once (settings.exportColumns, lib/stages.js; in backups with the interface), so the next
// export of the stage opens on it. 1.69: the POs only (as before), or the POs with their lines (lib/po-lines-export.js:
// each PO's lines read from Talentia, one at a time; Excel: a sheet of lines beside the POs'; CSV: one row per line),
// remembered. 1.91: the same choice for the reports whose rows are POs (reportExportDialog), the machinery shared
// (linesChoice, exportWithLines).
import { h, icon, keepFocus } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber } from '../lib/format.js';
import { offeredColumns, columnsOf, exportColumnsOf, withExportColumns } from '../lib/stages.js';
import { COLUMNS, exportTable } from './po-columns.js';
import { saveTables } from './exports.js';
import { recall, remember } from '../lib/prefs-memory.js';
import { collectOrderLines, linesTable, minutesLeft, linesToRead, MANY_LINE_READS } from '../lib/po-lines-export.js';
import { orderKey, poKey } from '../lib/po-key.js';
import { linesHeadOf } from '../lib/reports.js';
import { lineRefOf } from '../lib/budget-ledger.js';
import { filtersLine, missingBanner } from './export-scope.js';

// The POs only, or with their lines: the choice kept for the next export (lib/prefs-memory.js).
export const LINES_PREF = 'export.ordersLines';
// The PO's columns the sheet of lines repeats.
const KEY_COLUMNS = ['number', 'description', 'supplier', 'status', 'date', 'manualReceipt'];
const CURRENCY_COLUMNS = ['currency', 'amountInCurrency'];
// Whether a row's PO can be read in Talentia now (its lists hold it), else its lines are said not listed.
const readable = (ctx, r) => ctx.service.state.status === 'connected' && !!r.o?.id && (r.kind === 'order' || (r.kind === 'ledger' && r.listed === true));

// `rows`: what to save, in the list's order; `name`: the file's name (its date is added); `selection`: the POs ticked
// (else the list as shown); `env`: the columns' (ui/po-columns.js); `companies`: those the list is filtered on (1.84: the
// file's name says them; [] = all); `filters`: what limits the list, in words, and `missing`: why POs may be missing from it
// (1.92, ui/export-scope.js).
export function exportOrdersDialog(ctx, { stage, rows, name, env, selection = false, companies = [], filters = [], missing = [] }) {
  if (!rows.length) {
    toast(t('ex.nothing'), 'info');
    return null;
  }
  // As the list shows them, and whether Talentia has each PO received by hand (1.78), unless the list shows it already.
  const listed = columnsOf(ctx.settings, stage);
  const shown = listed.includes('manualReceipt') ? listed : [...listed, 'manualReceipt'];
  const saved = exportColumnsOf(ctx.settings, stage);
  let use = saved.use;
  // Nothing chosen yet: the picker starts from the columns shown.
  // A column kept but not offered now (the budget line, without any, 1.93): kept aside, and saved with the others.
  const offered = new Set(offeredColumns(stage));
  const aside = (saved.ids || []).filter((id) => !offered.has(id));
  let ids = saved.ids?.filter((id) => offered.has(id)) || [...listed];
  let picked = !!saved.ids;
  const label = (id) => t(COLUMNS[id].label);
  const names = (list) => list.map(label).join(', ');
  const columns = () => (use === 'chosen' ? ids : shown);
  let withLines = false;

  // Kept at once, with the settings as stored now (another tab may have changed one).
  const save = () => ctx.saveSettings((s) => ({ exportColumns: withExportColumns(s, stage, { ids: [...ids, ...aside], use }).exportColumns ?? null }))
    .catch((err) => toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000));

  const option = (value, iconName, title) => {
    const text = h('span', { 'data-testid': `xc-text-${value}` });
    const input = h('input', { type: 'radio', name: 'xc-use', value, 'data-testid': `xc-use-${value}`, onchange: () => choose(value) });
    const el = h('label', { class: 'view-opt', 'data-use': value }, input,
      h('span', { class: 'view-icon' }, icon(iconName, { size: 18 })),
      h('span', { class: 'opt-text' }, h('b', null, title), text));
    return { el, input, text };
  };
  const options = { shown: option('shown', 'eye', t('xc.shown')), chosen: option('chosen', 'columns', t('xc.chosen')) };
  options.shown.text.textContent = t('xc.shownText', { names: names(shown) });
  // The POs only, or with their lines (1.69); how long reading them may take said first (1.81).
  const lineItems = () => rows.map((r) => ({ key: r.key || orderKey(r.o), order: r.o, readable: readable(ctx, r) }));
  const what = linesChoice(ctx, lineItems(), (on) => { withLines = on; });

  const list = h('ol', { class: 'cols-list xc-list', 'data-testid': 'xc-list', 'aria-label': t('xc.chosen') });
  const count = h('span', { class: 'xc-count', 'data-testid': 'xc-count' });
  const picker = h('div', { class: 'xc-picker', 'data-testid': 'xc-picker' },
    h('p', { class: 'help' }, t('xc.help', { stage: t(`or.stage.${stage}`) })),
    h('div', { class: 'xc-tools' }, count,
      h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'xc-from-shown', onclick: () => change([...listed]) }, icon('eye', { size: 14 }), t('xc.fromShown')),
      h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'xc-clear', onclick: () => change([]) }, icon('x', { size: 14 }), t('xc.clear'))),
    list);
  const hint = h('span', { class: 'foot-note', 'data-testid': 'xc-hint' });
  const csvBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'xc-csv', onclick: busyClick(() => run('csv')) }, icon('file', { size: 14 }), t('ex.csv'));
  const xlsxBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'xc-xlsx', onclick: busyClick(() => run('xlsx')) }, icon('download', { size: 14 }), t('ex.xlsx'));

  function move(id, by) {
    const i = ids.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    change(next);
  }

  function draw() {
    for (const [value, o] of Object.entries(options)) {
      o.input.checked = use === value;
      o.el.classList.toggle('on', use === value);
    }
    options.chosen.text.textContent = picked && ids.length ? names(ids) : t('xc.chosenNew');
    picker.hidden = use !== 'chosen';
    count.textContent = tn('xc.count', ids.length);
    const rest = offeredColumns(stage).filter((id) => !ids.includes(id));
    keepFocus(list, () => list.replaceChildren(...[...ids, ...rest].map((id) => {
      const i = ids.indexOf(id);
      const on = i >= 0;
      return h('li', { class: `cols-item${on ? ' on' : ''}`, 'data-col': id },
        h('label', { class: 'cols-check' },
          h('input', {
            type: 'checkbox', checked: on, 'data-testid': `xc-col-${id}`,
            onchange: (e) => change(e.target.checked ? [...ids, id] : ids.filter((x) => x !== id)),
          }),
          h('span', { class: 'xc-pos', 'aria-hidden': 'true' }, on ? String(i + 1) : ''),
          h('span', null, label(id))),
        on ? h('span', { class: 'cols-move' },
          h('button', { type: 'button', class: 'btn ghost sm icon-only', 'data-testid': `xc-up-${id}`, disabled: i === 0, title: t('cols.up'), 'aria-label': t('cols.upNamed', { name: label(id) }), onclick: () => move(id, -1) }, icon('arrowUp', { size: 14 })),
          h('button', { type: 'button', class: 'btn ghost sm icon-only', 'data-testid': `xc-down-${id}`, disabled: i === ids.length - 1, title: t('cols.down'), 'aria-label': t('cols.downNamed', { name: label(id) }), onclick: () => move(id, 1) }, icon('arrowDown', { size: 14 }))) : null);
    })));
    const none = !columns().length;
    hint.textContent = none ? t('xc.none') : '';
    hint.hidden = !none;
    csvBtn.disabled = none;
    xlsxBtn.disabled = none;
  }

  function choose(value) {
    use = value;
    if (value === 'chosen') picked = true;
    draw();
    save();
  }

  function change(next) {
    ids = next;
    picked = true;
    draw();
    save();
  }

  async function run(format) {
    // A PO in another currency than its company's (1.71, Talentia's fkCodeDevise): its currency and amount in it too.
    const foreign = rows.some((r) => String(r.o?.raw?.fkCodeDevise || '').trim());
    const cols = foreign ? [...columns(), ...CURRENCY_COLUMNS.filter((id) => !columns().includes(id))] : columns();
    if (!cols.length) return;
    if (withLines) {
      await runWithLines(format, cols);
      return;
    }
    try {
      await saveTables({ name, companies, format, settings: ctx.settings, tables: [exportTable(t(`or.stage.${stage}`), rows, cols, env)] });
      m.close();
    } catch (err) {
      toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000);
    }
  }

  // ----- with lines (1.69): each PO's lines, kept ones reused, the others read one at a time; Stop keeps what was read.
  const ctrl = new AbortController();
  const runWithLines = (format, cols) => exportWithLines(ctx, m, {
    items: lineItems(), signal: ctrl.signal, name, companies, format,
    tables: (linesOf, ref) => {
      const sheetName = t(`or.stage.${stage}`);
      const of = (r) => linesOf(r.key || orderKey(r.o));
      return format === 'csv'
        ? [linesTable({ name: sheetName, head: exportTable(sheetName, rows, cols, env), rows, linesOf: of, t, ref })]
        : [exportTable(sheetName, rows, cols, env), linesTable({ name: t('xl.sheet'), head: keyHead(), rows, linesOf: of, t, ref })];
    },
  });

  // The PO's key columns, with its company after its number, for the sheet of lines.
  function keyHead() {
    const base = exportTable('', rows, KEY_COLUMNS, env);
    return {
      columns: [base.columns[0], { header: t('rp.col.company'), type: 'text' }, ...base.columns.slice(1)],
      rows: base.rows.map((cells, i) => [cells[0], rows[i].o?.company || '', ...cells.slice(1)]),
    };
  }

  draw();
  const m = openModal({
    title: selection ? t('xc.titleSelection') : t('xc.title', { stage: t(`or.stage.${stage}`) }), testId: 'orders-export-dialog', onClose: () => ctrl.abort(),
    content: h('div', null,
      h('p', { class: 'help', style: { marginTop: 0 }, 'data-testid': 'xc-lead' }, selection ? tn('xc.leadSelection', rows.length) : tn('xc.lead', rows.length)),
      missingBanner(missing),
      filters.length ? filtersLine(filters, { testId: 'xc-filters' }) : null,
      ...what.els,
      h('fieldset', { class: 'xc-use' }, h('legend', { class: 'sr-only' }, t('xc.columns')), h('div', { class: 'view-opts' }, options.shown.el, options.chosen.el)),
      picker),
    footer: [hint, h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'xc-cancel', onclick: () => m.close() }, t('g.cancel')), csvBtn, xlsxBtn],
  });
  return m;
}

// The POs only, or with their lines (1.69), as a pair of options, remembered (LINES_PREF); with lines and many POs to read
// from Talentia (1.81), how long that may take is said first. `items`: as collectOrderLines takes them. `onChange(on)`:
// called at once with the choice remembered, then on each change. Returns { els, withLines() }. Shared with the reports'
// exports (views/reports.js, 1.91).
export function linesChoice(ctx, items, onChange = () => {}) {
  let on = recall(LINES_PREF, 'po') === 'lines';
  const toRead = linesToRead(ctx.service, items);
  const long = h('div', { class: 'banner warn', 'data-testid': 'xl-long', hidden: true }, icon('clock'),
    h('div', { class: 'grow' }, (() => {
      const min = minutesLeft(toRead);
      return t('xl.long', { n: displayNumber(toRead, getLanguage()), time: min >= 120 ? t('xl.longHours', { n: Math.round(min / 60) }) : t('xl.longMinutes', { n: min }) });
    })()));
  const what = (value, iconName, title, text) => {
    const input = h('input', {
      type: 'radio', name: 'xc-what', value, 'data-testid': `xc-what-${value}`,
      onchange: () => {
        on = value === 'lines';
        remember(LINES_PREF, value);
        draw();
        onChange(on);
      },
    });
    const el = h('label', { class: 'view-opt', 'data-what': value }, input, h('span', { class: 'view-icon' }, icon(iconName, { size: 18 })),
      h('span', { class: 'opt-text' }, h('b', null, title), h('span', null, text)));
    return { el, input };
  };
  const whats = {
    po: what('po', 'file', t('xl.po'), t('xl.poText')),
    lines: what('lines', 'list', t('xl.lines'), t('xl.linesText')),
  };
  function draw() {
    for (const [value, o] of Object.entries(whats)) {
      o.input.checked = (value === 'lines') === on;
      o.el.classList.toggle('on', o.input.checked);
    }
    long.hidden = !on || toRead < MANY_LINE_READS;
  }
  draw();
  onChange(on);
  return {
    els: [h('fieldset', { class: 'xc-use xc-what' }, h('legend', { class: 'sr-only' }, t('xl.what')), h('div', { class: 'view-opts' }, whats.po.el, whats.lines.el)), long],
    withLines: () => on,
  };
}

// Saves with each PO's lines (1.69), in modal `m`: `items` [{ key, order, readable }] (as collectOrderLines takes them),
// those kept reused, the others read from Talentia one at a time, a progress bar and how long is left shown, Stop
// (`signal`) keeping what was read to save or not. Never a write to Talentia, nothing read again by itself. `tables(linesOf,
// ref)`: the file's tables (linesOf(key): { lines, missing }); saved as "`name` - with lines". Shared with the reports'
// exports (views/reports.js, 1.91).
export async function exportWithLines(ctx, m, { items, signal, name, companies = [], format, tables }) {
  const stopper = new AbortController();
  const stopNow = () => stopper.abort();
  if (signal?.aborted) stopNow();
  signal?.addEventListener('abort', stopNow);
  const bar = h('progress', { max: '1', value: '0', 'data-testid': 'xl-progress', 'aria-label': t('xl.reading') });
  const step = h('div', { class: 'muted', 'data-testid': 'xl-step' }, t('cx.starting'));
  const eta = h('div', { class: 'muted', 'data-testid': 'xl-eta' });
  const stop = h('button', { type: 'button', class: 'btn', 'data-testid': 'xl-stop', onclick: stopNow }, t('cx.stop'));
  m.setDismissible(false);
  m.setContent(h('div', { class: 'cx-body', 'data-testid': 'xl-reading' }, h('p', null, t('xl.reading')), bar, step, eta));
  m.setFooter([stop]);
  let got;
  try {
    got = await collectOrderLines({
      service: ctx.service, items, busy: () => !!ctx.sending || ctx.attaching > 0, signal: stopper.signal,
      onProgress: ({ done, toRead, spent, order }) => {
        bar.max = String(Math.max(1, toRead));
        bar.value = String(done);
        step.textContent = order ? t('xl.step', { done: done + 1, total: toRead, po: order.number }) : t('cx.making');
        const left = toRead - done;
        const min = minutesLeft(left, { done, spent });
        eta.textContent = !order || !left ? '' : min <= 1 ? t('xl.etaShort') : t('xl.eta', { n: min });
      },
    });
  } catch (err) {
    m.setDismissible(true);
    m.setContent(h('div', { class: 'banner bad', 'data-testid': 'xl-failed' }, icon('alert'), h('div', { class: 'grow' }, t('ex.failed', { error: err?.message || String(err) }))));
    m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'xl-close', onclick: () => m.close() }, t('g.done'))]);
    return;
  } finally {
    signal?.removeEventListener('abort', stopNow);
  }
  m.setDismissible(true);
  const save = async () => {
    const ref = lineRefOf(ctx.config?.org || null);
    try {
      await saveTables({ name: `${name} - ${t('xl.file')}`, companies, format, settings: ctx.settings, tables: tables((key) => got.lines.get(key), ref) });
      m.close();
    } catch (err) {
      toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000);
    }
  };
  if (!got.stopped) {
    await save();
    return;
  }
  // Stopped: what was read can still be saved, the POs not read marked.
  const missing = [...got.lines.values()].filter((x) => x.missing === 'stopped' || x.missing === 'signedOut').length;
  m.setContent(h('div', { class: 'banner warn', 'data-testid': 'xl-stopped' }, icon('alert'),
    h('div', { class: 'grow' }, tn('xl.stopped', missing))));
  m.setFooter([
    h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'xl-discard', onclick: () => m.close() }, t('g.cancel')),
    h('button', { type: 'button', class: 'btn primary', 'data-testid': 'xl-save-partial', onclick: busyClick(save) }, icon('download', { size: 14 }), t('xl.savePartial')),
  ]);
}

// A report's POs (Finance → Reports, 1.91) exported as `format` ('xlsx' | 'csv'), only them or with their lines, as the
// Purchase orders export offers it (same choice, remembered together). `title`: the report's; `name`: the file's; `tables`:
// what the report saves without lines; `sheet`: its sheet of POs (lib/reports.js poSheetOf), its rows those of
// `sheet.poFacts`. With lines: Excel adds the sheet of lines after the report's sheets; CSV holds the sheet of POs, a
// row per line. A PO is read only when Talentia's lists hold it now (else its lines are said not listed). `filters`,
// `missing`: as exportOrdersDialog's.
export function reportExportDialog(ctx, { title, name, format, tables, sheet, companies = [], note = '', filters = [], missing = [] }) {
  const facts = sheet.poFacts;
  const service = ctx.service;
  const orders = new Map([...(service.orders || []), ...(service.closedOrders?.orders || [])].map((o) => [orderKey(o), o]));
  const byNumber = new Map([...orders.values()].filter((o) => !o.company).reverse().map((o) => [String(o.number), o]));
  const orderOf = (f) => orders.get(f.key || poKey(f.company, f.number)) || byNumber.get(String(f.number)) || null;
  const rows = facts.map((f) => {
    const o = orderOf(f);
    return { key: f.key || poKey(f.company, f.number), o: o || { company: f.company, number: f.number, description: f.description }, readable: service.state.status === 'connected' && !!o?.id };
  });
  const items = rows.map((r) => ({ key: r.key, order: r.o, readable: r.readable }));
  const what = linesChoice(ctx, items);
  const ctrl = new AbortController();
  async function run() {
    if (what.withLines()) {
      await exportWithLines(ctx, m, {
        items, signal: ctrl.signal, name, companies, format,
        tables: (linesOf, ref) => {
          const of = (r) => linesOf(r.key);
          return format === 'csv'
            ? [linesTable({ name: sheet.name, head: sheet, rows, linesOf: of, t, ref })]
            : [...tables, linesTable({ name: t('xl.sheet'), head: linesHeadOf(facts), rows, linesOf: of, t, ref })];
        },
      });
      return;
    }
    try {
      await saveTables({ name, companies, format, settings: ctx.settings, tables });
      m.close();
    } catch (err) {
      toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000);
    }
  }
  const csv = format === 'csv';
  const m = openModal({
    title: t('rp.xl.title', { report: title }), testId: 'rp-export-dialog', onClose: () => ctrl.abort(),
    content: h('div', null,
      h('p', { class: 'help', style: { marginTop: 0 }, 'data-testid': 'rp-xl-lead' }, tn('rp.xl.lead', facts.length)),
      missingBanner(missing),
      filters.length ? filtersLine(filters, { testId: 'rp-xl-filters' }) : null,
      ...what.els,
      note ? h('p', { class: 'help', 'data-testid': 'rp-xl-note' }, note) : null),
    footer: [
      h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'rp-xl-cancel', onclick: () => m.close() }, t('g.cancel')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rp-xl-go', onclick: busyClick(run) },
        icon(csv ? 'file' : 'download', { size: 14 }), t(csv ? 'ex.csv' : 'ex.xlsx')),
    ],
  });
  return m;
}
