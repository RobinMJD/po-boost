// Importing budget lines, and budget IDs with their POs (1.93, lib/budget-import.js): the file, its columns, then what
// importing it would change (new, changed, left out and why), before anything is saved. The file is read in this browser.
import { h, icon, clear } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayNumber } from '../lib/format.js';
import * as store from '../lib/store.js';
import { BOOK_KEYS, BOOK_LIMITS, bookOf, linksOf, withLinks } from '../lib/budget-book.js';
import {
  FILE_LIMITS, SEPARATORS, readBudgetRows, headerIndexOf, tableFrom, guessLineMapping, guessLinkMapping, valuesIn, planLines, planLinks,
} from '../lib/budget-import.js';
import { ENCODINGS, hasUnreadable } from '../lib/text-encoding.js';
import { IMPORT_COLUMNS, templateColumns, templateCsv, templateXlsx } from '../lib/budget-templates.js';
import { csvFormatOf } from '../lib/csv.js';
import { XLSX_TYPE } from '../lib/xlsx.js';
import { downloadBlob } from './exports.js';
import { budgetFormats, budgetYears, lineWords, percentText } from './budget-line.js';

const LISTED = 200;

// What the file must contain (each column, needed or not, an example) and the empty templates to start from, Excel or CSV.
function templateHelp(ctx, kind) {
  const columns = templateColumns(kind, t);
  const save = (ext, build) => busyClick(async () => {
    const name = `${t(`bb.tpl.file.${kind}`)}.${ext}`;
    downloadBlob(name, await build());
    toast(t('ex.saved', { name }));
  });
  const button = (ext, onclick) => h('button', { type: 'button', class: 'btn sm', 'data-testid': `bb-tpl-${ext}`, onclick }, icon('download', { size: 14 }), t(`bb.tpl.${ext}`));
  const about = h('details', { class: 'bb-check', open: true, 'data-testid': 'bb-tpl-columns' }, h('summary', null, t('bb.tpl.title')),
    h('div', { class: 'table-wrap bb-tpl-list' }, h('table', { class: 'table compact' },
      h('thead', null, h('tr', null, ...['column', 'need', 'about', 'example'].map((x) => h('th', null, t(`bb.tpl.col.${x}`))))),
      h('tbody', null, ...columns.map((c) => h('tr', { 'data-column': c.id }, h('th', { scope: 'row' }, c.header), h('td', null, t(c.required ? 'bb.tpl.required' : 'bb.tpl.optional')), h('td', null, c.about), h('td', null, c.example)))))),
    h('p', { class: 'help' }, t(`bb.tpl.${kind}.note`)));
  const el = h('div', { class: 'stack bb-tpl', 'data-testid': 'bb-tpl' }, about,
    h('div', { class: 'bb-tpl-get' }, h('span', { class: 'help' }, t('bb.tpl.start')),
      button('xlsx', save('xlsx', async () => new Blob([await templateXlsx(kind, t)], { type: XLSX_TYPE }))),
      button('csv', save('csv', () => new Blob([templateCsv(kind, t, csvFormatOf(getLanguage(), ctx.settings.csvSeparator))], { type: 'text/csv;charset=utf-8' })))));
  return { el, fold: () => { about.open = false; } };
}

const SAMPLE_ROWS = 5;
const encodingWords = ([, code, region]) => (region ? `${t(`bb.read.enc.${region}`)} (${code})` : code);

// How a CSV file was read, each part changeable by hand, and a sample of what that gives. `show`: whether the part is open.
// `pick({ separator } or { encoding })`: read again with that choice.
export function readHelp(csv, table, { show, onToggle, pick }) {
  const separators = SEPARATORS.includes(csv.separator) ? SEPARATORS : [...SEPARATORS, csv.separator];
  const encoding = ENCODINGS.find(([id]) => id === csv.encoding);
  const select = (id, values, value, words) => h('div', { class: 'field' }, h('label', { for: `bb-read-${id}` }, t(`bb.read.${id}`)),
    h('select', { class: 'input', id: `bb-read-${id}`, 'data-testid': `bb-read-${id}`, onchange: (e) => pick(id, values[Number(e.target.value)]) },
      ...values.map((v, i) => h('option', { value: String(i), selected: v === value }, words(v)))));
  // Rows that show a wrong encoding first: unreadable characters, then accented ones.
  const rank = (r) => { const s = r.cells.join(''); return hasUnreadable(s) ? 0 : /[^\u0000-\u007f]/.test(s) ? 1 : 2; };
  const rows = table.rows.map((r) => [rank(r), r]).sort((a, b) => a[0] - b[0]).slice(0, SAMPLE_ROWS).map((x) => x[1]).sort((a, b) => a.n - b.n);
  const seen = (s) => s.replace(/[\u0000\u0080-\u009f]/g, '\ufffd');
  return h('details', { class: 'bb-check bb-read', open: show, 'data-testid': 'bb-read', ontoggle: (e) => onToggle(e.target.open) },
    h('summary', { 'data-testid': 'bb-read-summary' }, t('bb.read.summary', { separator: csv.separator === '\t' ? t('bb.read.tab') : csv.separator, encoding: encoding[1] })),
    h('div', { class: 'stack' },
      csv.unsure ? h('p', { class: 'help bb-warn', 'data-testid': 'bb-read-why' }, icon('alert', { size: 14 }), ' ', t(`bb.read.why.${csv.unsure}`)) : null,
      h('div', { class: 'bl-map' },
        select('separator', separators, csv.separator, (v) => (SEPARATORS.includes(v) ? t(`bb.read.sep.${SEPARATORS.indexOf(v)}`) : v)),
        select('encoding', ENCODINGS.map(([id]) => id), csv.encoding, (v) => encodingWords(ENCODINGS.find(([id]) => id === v)))),
      h('p', { class: 'help' }, t('bb.read.sample')),
      h('div', { class: 'table-wrap bb-check-list' }, h('table', { class: 'table compact bb-sample', 'data-testid': 'bb-read-sample' },
        h('thead', null, h('tr', null, h('th', null, t('bb.check.row')), ...table.headers.map((x) => h('th', null, seen(x))))),
        h('tbody', null, ...rows.map((r) => h('tr', null, h('td', null, String(r.n)), ...r.cells.map((c) => h('td', null, seen(c))))))))));
}

// The dialog both imports share. `kind`: 'lines' or 'links' (its template). `guess(table)`; `extra(table, mapping, redraw)`
// → an element or null under the columns; `check(table, mapping)` → { el, count, save() }.
function importDialog(ctx, { kind, testId, title, text, guess, extra = () => null, check, saveKey, note }) {
  const fields = IMPORT_COLUMNS[kind].map((c) => ({ id: c.id, optional: !c.required }));
  const template = templateHelp(ctx, kind);
  let bytes = null;
  let name = '';
  let file = null;
  let header = 0;
  let table = null;
  let mapping = {};
  let plan = null;
  let seq = 0;
  // A CSV's reading: the user's choice for this file, whether that part is open, and whether unreadable characters are accepted.
  let choice = {};
  let readOpen = null;
  let accepted = false;
  const problem = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'bb-import-problem', hidden: true });
  const area = h('div', { class: 'stack bb-import-area' });
  const extraBox = h('div');
  const result = h('div', { class: 'stack', 'data-testid': 'bb-import-check', 'aria-live': 'polite' });
  const say = (message) => {
    problem.hidden = !message;
    problem.textContent = message || '';
  };
  const save = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'bb-import-save', disabled: true,
    onclick: busyClick(async () => {
      try {
        await plan.save(name);
      } catch (err) {
        return say(errorText(err));
      }
      m.close();
      return undefined;
    }),
  }, icon('save', { size: 16 }), h('span', null, t('bb.imp.save')));
  const recheck = () => {
    plan = null;
    clear(result);
    save.disabled = true;
    save.lastElementChild.textContent = t('bb.imp.save');
    // Headings only: an unfilled template.
    if (!table.rows.length) return result.append(h('p', { class: 'help bb-warn', 'data-testid': 'bb-import-empty' }, icon('alert', { size: 14 }), ' ', t('bb.imp.empty')));
    const missing = fields.filter((f) => !f.optional && mapping[f.id] == null);
    if (missing.length) return result.append(h('p', { class: 'help', 'data-testid': 'bb-import-missing' }, t('bb.imp.choose', { list: missing.map((f) => t(`bb.map.${f.id}`)).join(', ') })));
    plan = check(table, mapping);
    result.append(plan.el);
    save.disabled = !plan.count || (!!file.csv?.bad && !accepted);
    save.lastElementChild.textContent = plan.count ? tn(saveKey, plan.count) : t('bb.imp.save');
    return undefined;
  };
  const redrawExtra = () => {
    clear(extraBox);
    const el = extra(table, mapping, recheck);
    if (el) extraBox.append(el);
  };
  const useTable = () => {
    table = tableFrom(file.rows, header);
    mapping = guess(table);
    draw();
  };
  function draw() {
    const select = (id, value, options, onChange, label) => h('div', { class: 'field' }, h('label', { for: `bb-map-${id}` }, label),
      h('select', { class: 'input', id: `bb-map-${id}`, 'data-testid': `bb-map-${id}`, onchange: (e) => onChange(e.target.value) },
        ...options.map(([v, words]) => h('option', { value: v, selected: v === value }, words))));
    const columns = table.headers.map((x, i) => [String(i), x]);
    const sheetSelect = file.sheets.length > 1 ? select('sheet', String(file.sheet), file.sheets.map((x, i) => [String(i), x]), (v) => read(Number(v)), t('bb.imp.sheet')) : null;
    const headerSelect = select('header', String(header), file.rows.slice(0, FILE_LIMITS.headerRows).map((r, i) => [String(i), t('bb.imp.headerRow', { n: r.n, text: r.cells.filter(Boolean).slice(0, 3).join(' · ').slice(0, 60) })]),
      (v) => { header = Number(v); useTable(); }, t('bb.imp.header'));
    const reading = file.csv ? readHelp(file.csv, table, { show: readOpen ?? !!file.csv.unsure, onToggle: (open) => { readOpen = open; }, pick }) : null;
    const accept = file.csv?.bad ? h('label', { class: 'pref-check' }, h('input', { type: 'checkbox', checked: accepted, 'data-testid': 'bb-read-accept', onchange: (e) => { accepted = e.target.checked; recheck(); } }),
      h('span', null, t('bb.read.accept'))) : null;
    if (!table.rows.length) {
      // Nothing to map: only the choices that could lead to rows (another reading, sheet or row of headings).
      clear(area).append(...[reading, accept, h('div', { class: 'bl-map' }, sheetSelect, file.rows.length > 1 ? headerSelect : null), result].filter(Boolean));
      clear(extraBox);
      recheck();
      return;
    }
    clear(area).append(...[reading, accept].filter(Boolean),
      h('div', { class: 'bl-map' }, sheetSelect, headerSelect),
      h('p', { class: 'help' }, t('bb.imp.mapHelp')),
      h('div', { class: 'bl-map' }, ...fields.map((f) => select(f.id, mapping[f.id] == null ? '' : String(mapping[f.id]), [['', t(f.optional ? 'bb.imp.noColumn' : 'bb.imp.pickColumn')], ...columns], (v) => {
        mapping = { ...mapping, [f.id]: v === '' ? null : Number(v) };
        redrawExtra();
        recheck();
      }, t(f.optional ? 'bb.imp.optional' : 'bb.imp.needed', { name: t(`bb.map.${f.id}`) })))),
      extraBox, file.more ? h('p', { class: 'help bb-warn', 'data-testid': 'bb-import-more' }, icon('alert', { size: 14 }), ' ', t('bb.imp.more', { n: displayNumber(FILE_LIMITS.rows, getLanguage()) })) : '', result);
    redrawExtra();
    recheck();
  }
  async function pick(part, value) {
    choice = { ...choice, [part]: value };
    readOpen = true;
    await read(file.sheet);
    area.querySelector(`#bb-read-${part}`)?.focus();
  }
  async function read(sheet = 0) {
    const mine = ++seq;
    say('');
    save.disabled = true;
    accepted = false;
    try {
      const got = await readBudgetRows(bytes, { sheet, ...choice });
      if (mine !== seq) return;
      file = got;
    } catch (err) {
      if (mine !== seq) return;
      clear(area);
      say(t(err?.code === 'tooLarge' ? 'bb.imp.tooLarge' : 'bb.imp.unreadable', { mb: FILE_LIMITS.bytes / 1024 / 1024 }));
      return;
    }
    header = headerIndexOf(file.rows);
    template.fold();
    useTable();
  }
  const input = h('input', {
    type: 'file', id: 'bb-import-file', class: 'input', 'data-testid': 'bb-import-file', accept: '.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    onchange: async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > FILE_LIMITS.bytes) {
        clear(area);
        save.disabled = true;
        say(t('bb.imp.tooLarge', { mb: FILE_LIMITS.bytes / 1024 / 1024 }));
        return;
      }
      name = f.name;
      bytes = new Uint8Array(await f.arrayBuffer());
      choice = {};
      readOpen = null;
      await read();
    },
  });
  const m = openModal({
    title, testId, size: 'xl',
    content: h('div', { class: 'stack bb-dialog' }, h('p', null, text), template.el, h('div', { class: 'field' }, h('label', { for: 'bb-import-file' }, t('bb.imp.file')), input), problem, area, h('p', { class: 'help' }, note)),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'bb-import-cancel', onclick: () => m.close() }, t('g.cancel')), save],
  });
  return m;
}

// What an import would do, one closed list per kind: `groups` [{ id, n, head, rows, cells(row), open }].
// `warn`: said under the counts.
function groupsOf(groups, warn = null) {
  return h('div', { class: 'stack' },
    h('p', { class: 'bl-chips', 'data-testid': 'bb-import-counts' }, ...groups.map((g) => h('span', { hidden: !g.n, class: `chip bl-tag ${g.tone || ''}`, 'data-count': `${g.id}:${g.n}` }, tn(`bb.check.${g.id}`, g.n)))),
    warn ? h('p', { class: 'help bb-warn', 'data-testid': 'bb-import-unsure' }, icon('alert', { size: 14 }), ' ', warn) : null,
    ...groups.filter((g) => g.rows?.length).map((g) => h('details', { class: 'bb-check', open: !!g.open, 'data-testid': `bb-check-${g.id}` }, h('summary', null, tn(`bb.check.${g.id}`, g.n)),
      h('div', { class: 'table-wrap bb-check-list' }, h('table', { class: 'table compact' }, h('thead', null, h('tr', null, ...g.head.map((x) => h('th', { class: x.num ? 'num' : null }, x.label ?? x)))),
        h('tbody', null, ...g.rows.slice(0, LISTED).map((r) => h('tr', null, ...g.cells(r).map((c, i) => h('td', { class: g.head[i]?.num ? 'num' : null }, c))))))),
      g.rows.length > LISTED ? h('p', { class: 'help' }, t('bb.check.more', { n: g.rows.length - LISTED })) : null)));
}
const reasonOf = (x) => t(`bb.skip.${x.reason}`, { value: x.value || '—', n: { fullLines: BOOK_LIMITS.lines, full: BOOK_LIMITS.lines, parts: BOOK_LIMITS.parts }[x.reason] ?? BOOK_LIMITS.id });
const undoTo = (ctx, before) => ({ label: t('bk.undo'), testId: 'bb-undo', run: async () => { await store.updateMany(Object.keys(before), () => before); await ctx.budgets.refresh(); } });

export function importBudgetLines(ctx, { onDone = null } = {}) {
  const { money, fyName } = budgetFormats(ctx);
  let fy = ctx.budgets.year();
  let costCenters = null;
  let column;
  const amount = (v) => (v == null ? '—' : money(v));
  return importDialog(ctx, {
    kind: 'lines', testId: 'bb-import-lines', title: t('bb.imp.linesTitle'), text: t('bb.imp.linesText'), note: t('bb.imp.local'), saveKey: 'bb.imp.saveLines',
    guess: (table) => guessLineMapping(table, ctx.budgets.ref),
    extra: (table, mapping, recheck) => {
      const yearField = h('div', { class: 'field bb-imp-year' }, h('label', { for: 'bb-imp-fy' }, t(mapping.year == null ? 'bb.imp.fy' : 'bb.imp.fyEmpty')),
        h('select', { class: 'input', id: 'bb-imp-fy', 'data-testid': 'bb-imp-fy', onchange: (e) => { fy = Number(e.target.value); recheck(); } }, ...budgetYears(ctx).map((y) => h('option', { value: String(y), selected: y === fy }, fyName(y)))));
      if (mapping.costCenter !== column) costCenters = null;
      column = mapping.costCenter;
      const values = column == null ? [] : valuesIn(table, column);
      if (values.length < 2) return yearField;
      const boxes = values.map((v) => ({ ...v, el: h('input', { type: 'checkbox', value: v.value, checked: !costCenters || costCenters.has(v.value), 'data-testid': 'bb-imp-cc', onchange: () => took() }) }));
      const summary = h('summary', { 'data-testid': 'bb-imp-ccs' });
      const said = () => { summary.textContent = costCenters ? t('bb.imp.ccSome', { n: costCenters.size, total: values.length }) : t('bb.imp.ccAll', { total: values.length }); };
      const took = () => {
        const on = boxes.filter((b) => b.el.checked).map((b) => b.value);
        costCenters = on.length === boxes.length ? null : new Set(on);
        said();
        recheck();
      };
      const all = (checked) => h('button', { type: 'button', class: 'link-btn', 'data-testid': checked ? 'bb-imp-cc-all' : 'bb-imp-cc-none', onclick: () => { for (const b of boxes) if (!b.row.hidden) b.el.checked = checked; took(); } }, t(checked ? 'bb.imp.ccPickAll' : 'bb.imp.ccPickNone'));
      for (const b of boxes) b.row = h('label', { class: 'bd-value' }, b.el, h('span', null, b.value || t('bb.imp.ccEmpty')), h('span', { class: 'sub' }, tn('bb.imp.rows', b.count)));
      said();
      return h('div', { class: 'stack' }, yearField, h('details', { class: 'bb-rule' }, summary,
        h('div', { class: 'bb-imp-cc-tools' }, values.length > 8 ? h('input', {
          type: 'search', class: 'input', placeholder: t('bb.imp.ccSearch'), 'aria-label': t('bb.imp.ccSearch'), 'data-testid': 'bb-imp-cc-search',
          oninput: (e) => { const q = e.target.value.trim().toLowerCase(); for (const b of boxes) b.row.hidden = !!q && !b.value.toLowerCase().includes(q); },
        }) : null, all(true), all(false)), h('div', { class: 'bd-values' }, ...boxes.map((b) => b.row))));
    },
    check: (table, mapping) => {
      const options = { fy, costCenters };
      const plan = planLines(table, mapping, { book: ctx.budgets.book, ...options });
      const years = (line) => Object.entries(line.years).map(([y, a]) => `${fyName(y)}: ${[a.budget != null ? `${t('bb.budget')} ${money(a.budget)}` : '', a.forecast != null ? `${t('bb.forecast')} ${money(a.forecast)}` : ''].filter(Boolean).join(', ')}`).join(' · ') || '—';
      const what = (c) => t('bb.check.change', {
        what: c.year ? `${t(`bb.${c.field}`)} ${fyName(c.year)}` : t(`bb.${c.field}`), from: c.year ? amount(c.from) : c.from || '—', to: c.year ? amount(c.to) : c.to,
      });
      return {
        count: plan.added.length + plan.changed.length,
        el: groupsOf([
          { id: 'added', n: plan.added.length, tone: 'ok', open: true, rows: plan.added, head: [t('bb.check.row'), t('bb.id'), t('bb.name'), t('bb.costCenter'), t('bb.check.amounts')], cells: (x) => [String(x.n), x.line.id, x.line.name, x.line.costCenter, years(x.line)] },
          { id: 'changed', n: plan.changed.length, tone: 'split', open: true, rows: plan.changed, head: [t('bb.check.row'), t('bb.id'), t('bb.check.what')], cells: (x) => [String(x.n), lineWords(x.before), x.changes.map(what).join(' · ')] },
          { id: 'skipped', n: plan.skipped.length, tone: 'warn', open: plan.skipped.some((x) => x.reason !== 'costCenter'), rows: [...plan.skipped].sort((a, b) => (a.reason === 'costCenter') - (b.reason === 'costCenter') || a.n - b.n), head: [t('bb.check.row'), t('bb.id'), t('bb.check.why')], cells: (x) => [String(x.n), x.id || '—', reasonOf(x)] },
          { id: 'merged', n: plan.merged.length, tone: 'warn', rows: plan.merged, head: [t('bb.id'), t('bb.year'), t('bb.check.rows')], cells: (x) => [x.id, fyName(x.year), x.rows.join(', ')] },
          { id: 'same', n: plan.same.length }, { id: 'kept', n: plan.kept },
        ], plan.unsure ? t('bb.check.unsure', { value: plan.unsure.value, read: displayNumber(plan.unsure.read, getLanguage(), 2) }) : null),
        save: async (name) => {
          let before;
          let done;
          await store.updateMany([BOOK_KEYS.book], (now) => {
            const book = bookOf(now[BOOK_KEYS.book]);
            before = { [BOOK_KEYS.book]: now[BOOK_KEYS.book] ?? null };
            done = planLines(table, mapping, { book, ...options });
            return { [BOOK_KEYS.book]: { ...book, lines: done.lines } };
          });
          await ctx.budgets.refresh();
          toast(t('bb.imp.savedLines', { added: done.added.length, changed: done.changed.length, name }), 'ok', 9000, { action: undoTo(ctx, before) });
          onDone?.({ fy });
        },
      };
    },
  });
}

// `ledger`: the POs of Talentia's lists PO Boost has read, to find the company of a number and say which are not in them.
export function importBudgetLinks(ctx, { ledger, onDone = null } = {}) {
  const { fyName } = budgetFormats(ctx);
  const byNumber = new Map();
  for (const key of Object.keys(ledger?.pos || {})) {
    const i = key.lastIndexOf('|');
    const number = key.slice(i + 1);
    byNumber.set(number, [...(byNumber.get(number) || []), key.slice(0, i)]);
  }
  let create = true;
  const partsWords = (parts) => parts.map((p) => [p.id, p.share < 0.9995 ? percentText(p.share) : '', p.fy ? fyName(p.fy) : ''].filter(Boolean).join(' ')).join(' + ');
  const poWords = (key) => { const i = key.lastIndexOf('|'); return t('bb.poOf', { n: key.slice(i + 1), company: key.slice(0, i) }); };
  return importDialog(ctx, {
    kind: 'links', testId: 'bb-import-links', title: t('bb.imp.linksTitle'), text: t('bb.imp.linksText'), note: t('bb.imp.local'), saveKey: 'bb.imp.saveLinks',
    guess: (table) => guessLinkMapping(table, ctx.budgets.ref),
    extra: (table, mapping, recheck) => h('label', { class: 'pref-check' }, h('input', { type: 'checkbox', checked: create, 'data-testid': 'bb-imp-create', onchange: (e) => { create = e.target.checked; recheck(); } }),
      h('span', null, h('b', null, t('bb.imp.create')), h('span', { class: 'help' }, t('bb.imp.createHelp')))),
    check: (table, mapping) => {
      const options = { create, companiesOf: (n) => byNumber.get(n) || [], isSeen: (key) => !!ledger?.pos?.[key] };
      const plan = planLinks(table, mapping, { book: ctx.budgets.book, links: ctx.budgets.links, ...options });
      return {
        count: plan.added.length + plan.changed.length,
        el: groupsOf([
          { id: 'linked', n: plan.added.length, tone: 'ok', open: true, rows: plan.added, head: [t('bb.check.row'), t('bb.check.po'), t('bb.line')], cells: (x) => [String(x.n), poWords(x.key), partsWords(x.parts)] },
          { id: 'relinked', n: plan.changed.length, tone: 'split', open: true, rows: plan.changed, head: [t('bb.check.row'), t('bb.check.po'), t('bb.check.what')], cells: (x) => [String(x.n), poWords(x.key), t('bb.check.change', { what: t('bb.line'), from: partsWords(x.before), to: partsWords(x.parts) })] },
          { id: 'created', n: plan.created.length, tone: 'split', rows: plan.created, head: [t('bb.check.row'), t('bb.id')], cells: (x) => [String(x.n), x.line.id] },
          { id: 'skipped', n: plan.skipped.length, tone: 'warn', open: true, rows: plan.skipped, head: [t('bb.check.row'), t('bb.id'), t('bb.check.po'), t('bb.check.why')], cells: (x) => [String(x.n), x.id || '—', x.po || '—', x.reason === 'full' ? t('bb.link.full', { n: displayNumber(BOOK_LIMITS.links, getLanguage()) }) : reasonOf(x)] },
          { id: 'unseen', n: plan.unseen, tone: 'warn' }, { id: 'same', n: plan.same.length },
        ]),
        save: async (name) => {
          let before;
          let done;
          await store.updateMany([BOOK_KEYS.book, BOOK_KEYS.links], (now) => {
            before = { [BOOK_KEYS.book]: now[BOOK_KEYS.book] ?? null, [BOOK_KEYS.links]: now[BOOK_KEYS.links] ?? null };
            const book = bookOf(now[BOOK_KEYS.book]);
            done = planLinks(table, mapping, { book, links: linksOf(now[BOOK_KEYS.links]), ...options });
            return { ...(done.created.length ? { [BOOK_KEYS.book]: { ...book, lines: done.lines } } : {}), [BOOK_KEYS.links]: withLinks(now[BOOK_KEYS.links], new Map(Object.entries(done.pos))) };
          });
          await ctx.budgets.refresh();
          toast(t('bb.imp.savedLinks', { n: done.added.length + done.changed.length, name }), 'ok', 9000, { action: undoTo(ctx, before) });
          onDone?.();
        },
      };
    },
  });
}
