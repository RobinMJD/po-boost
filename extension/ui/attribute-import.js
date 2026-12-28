// Importing the attributes of existing POs (1.97, lib/attribute-import.js): the template (empty, or with the POs asked for
// already in it), the file, its columns, what it says that cannot be used and why. What it says goes on to the review every
// change of several POs does (ui/attributes.js): nothing is written before. The file is read in this browser.
import { h, icon, clear } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber } from '../lib/format.js';
import { FILE_LIMITS, readBudgetRows, headerIndexOf, tableFrom } from '../lib/budget-import.js';
import { attributeTemplateColumns, attributeTemplateCsv, attributeTemplateXlsx, guessAttributeMapping, planAttributes } from '../lib/attribute-import.js';
import { nameIn } from '../lib/attribute-defs.js';
import { csvFormatOf } from '../lib/csv.js';
import { XLSX_TYPE } from '../lib/xlsx.js';
import { downloadBlob } from './exports.js';
import { readHelp } from './budget-imports.js';
import { attributeLabel } from './attributes-state.js';
import { problemText, reviewChanges } from './attributes.js';

const LISTED = 200;

// `orders`: every PO PO Boost can write to (those of the lists); `offered`: the POs a template can be filled with.
export function importAttributes(ctx, { orders, offered = [], onDone = null }) {
  const defs = ctx.attributes.defs;
  const lang = getLanguage();
  let bytes = null;
  let file = null;
  let header = 0;
  let table = null;
  let mapping = {};
  let plan = null;
  let seq = 0;
  let choice = {};
  let readOpen = null;
  let accepted = false;
  const byNumber = new Map();
  for (const o of orders) byNumber.set(String(o.number), [...(byNumber.get(String(o.number)) || []), o]);
  const find = (po, company) => (byNumber.get(po) || []).filter((o) => !company || String(o.company).toLowerCase() === company.toLowerCase());

  // ---------------------------------------------------------------- the template

  const withPos = h('input', { type: 'checkbox', 'data-testid': 'at-tpl-pos', disabled: !offered.length });
  const get = (ext) => h('button', {
    type: 'button', class: 'btn sm', 'data-testid': `at-tpl-${ext}`,
    onclick: busyClick(async () => {
      const list = withPos.checked ? offered : [];
      const name = `${t('at.tpl.file')}.${ext}`;
      downloadBlob(name, ext === 'xlsx' ? new Blob([await attributeTemplateXlsx(defs, t, lang, list)], { type: XLSX_TYPE })
        : new Blob([attributeTemplateCsv(defs, t, lang, csvFormatOf(lang, ctx.settings.csvSeparator), list)], { type: 'text/csv;charset=utf-8' }));
      toast(t('ex.saved', { name }));
    }),
  }, icon('download', { size: 14 }), t(`bb.tpl.${ext}`));
  const about = h('details', { class: 'bb-check', open: true, 'data-testid': 'at-tpl-columns' }, h('summary', null, t('bb.tpl.title')),
    h('div', { class: 'table-wrap bb-tpl-list' }, h('table', { class: 'table compact' },
      h('thead', null, h('tr', null, ...['column', 'need', 'about', 'example'].map((x) => h('th', null, t(`bb.tpl.col.${x}`))))),
      h('tbody', null, ...attributeTemplateColumns(defs, t, lang).map((c) => h('tr', { 'data-column': c.id }, h('th', { scope: 'row' }, c.header), h('td', null, t(c.required ? 'bb.tpl.required' : 'bb.tpl.optional')), h('td', null, c.about), h('td', null, c.example)))))),
    h('p', { class: 'help' }, t('at.tpl.note')));
  const template = h('div', { class: 'stack bb-tpl' }, about,
    h('div', { class: 'bb-tpl-get' }, h('span', { class: 'help' }, t('bb.tpl.start')), get('xlsx'), get('csv'),
      offered.length ? h('label', { class: 'pref-check' }, withPos, h('span', null, tn('at.tpl.withPos', offered.length))) : null));

  // ---------------------------------------------------------------- the file

  const problem = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'at-import-problem', hidden: true });
  const area = h('div', { class: 'stack bb-import-area' });
  const result = h('div', { class: 'stack', 'data-testid': 'at-import-check', 'aria-live': 'polite' });
  const say = (text) => { problem.hidden = !text; problem.textContent = text || ''; };
  const next = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'at-import-next', disabled: true,
    onclick: () => reviewChanges(ctx, { title: t('at.imp.review'), rows: plan.rows, keep: true, onStart: () => m.close(), onDone }),
  }, t('at.tag.review'));
  const reasonOf = (x) => (x.reason === 'value' ? t('at.imp.skip.value', { name: attributeLabel(x.key), value: x.text, why: x.problem.problem ? problemText(x.problem) : '' }).trim()
    : t(`at.imp.skip.${x.reason}`, { name: x.key ? attributeLabel(x.key) : '', value: x.text || x.po || '—', companies: x.companies || '' }));
  const warn = (testId, text) => h('p', { class: 'help bb-warn', 'data-testid': testId }, icon('alert', { size: 14 }), ' ', text);

  function recheck() {
    plan = null;
    clear(result);
    next.disabled = true;
    if (!table.rows.length) return result.append(warn('at-import-empty', t('bb.imp.empty')));
    if (mapping.po == null) return result.append(h('p', { class: 'help', 'data-testid': 'at-import-missing' }, t('bb.imp.choose', { list: t('or.col.number') })));
    if (!defs.some((d) => mapping[d.key] != null)) return result.append(h('p', { class: 'help', 'data-testid': 'at-import-missing' }, t('at.imp.noAttribute')));
    plan = planAttributes(table, mapping, defs, { find });
    const { rows, skipped, pos, blank } = plan;
    result.append(...[
      h('p', { class: 'bl-chips', 'data-testid': 'at-import-counts', 'data-values': String(rows.length), 'data-pos': String(pos), 'data-skipped': String(skipped.length) },
        h('span', { class: 'chip bl-tag' }, `${tn('at.review.count', rows.length)} · ${tn('at.n.pos', pos)}`),
        skipped.length ? h('span', { class: 'chip bl-tag warn' }, tn('at.imp.skipped', skipped.length)) : null,
        blank ? h('span', { class: 'chip bl-tag' }, tn('at.imp.blank', blank)) : null),
      skipped.length ? h('details', { class: 'bb-check', open: !rows.length || skipped.length <= 20, 'data-testid': 'at-import-skipped' }, h('summary', null, tn('at.imp.skipped', skipped.length)),
        h('div', { class: 'table-wrap bb-check-list' }, h('table', { class: 'table compact' }, h('thead', null, h('tr', null, h('th', null, t('bb.check.row')), h('th', null, t('or.col.number')), h('th', null, t('at.imp.why')))),
          h('tbody', null, ...skipped.slice(0, LISTED).map((x) => h('tr', { 'data-reason': x.reason }, h('td', null, String(x.n)), h('td', null, x.po || '—'), h('td', null, reasonOf(x))))))),
        skipped.length > LISTED ? h('p', { class: 'help' }, t('bb.check.more', { n: skipped.length - LISTED })) : null) : null,
    ].filter(Boolean));
    next.disabled = !rows.length || (!!file.csv?.bad && !accepted);
    return undefined;
  }
  const useTable = () => {
    table = tableFrom(file.rows, header);
    mapping = guessAttributeMapping(table, defs);
    draw();
  };
  function draw() {
    const select = (id, value, options, onChange, label) => h('div', { class: 'field' }, h('label', { for: `at-map-${id}` }, label),
      h('select', { class: 'input', id: `at-map-${id}`, 'data-testid': `at-map-${id}`, onchange: (e) => onChange(e.target.value) }, ...options.map(([v, words]) => h('option', { value: v, selected: v === value }, words))));
    const columns = table.headers.map((x, i) => [String(i), x]);
    const sheet = file.sheets.length > 1 ? select('sheet', String(file.sheet), file.sheets.map((x, i) => [String(i), x]), (v) => read(Number(v)), t('bb.imp.sheet')) : null;
    const headings = select('header', String(header), file.rows.slice(0, FILE_LIMITS.headerRows).map((r, i) => [String(i), t('bb.imp.headerRow', { n: r.n, text: r.cells.filter(Boolean).slice(0, 3).join(' · ').slice(0, 60) })]),
      (v) => { header = Number(v); useTable(); }, t('bb.imp.header'));
    const field = (id, name, needed) => select(id, mapping[id] == null ? '' : String(mapping[id]), [['', t(needed ? 'bb.imp.pickColumn' : 'bb.imp.noColumn')], ...columns], (v) => {
      mapping = { ...mapping, [id]: v === '' ? null : Number(v) };
      recheck();
    }, t(needed ? 'bb.imp.needed' : 'bb.imp.optional', { name }));
    clear(area).append(...[
      file.csv ? readHelp(file.csv, table, { show: readOpen ?? !!file.csv.unsure, onToggle: (open) => { readOpen = open; }, pick }) : null,
      file.csv?.bad ? h('label', { class: 'pref-check' }, h('input', { type: 'checkbox', checked: accepted, onchange: (e) => { accepted = e.target.checked; recheck(); } }), h('span', null, t('bb.read.accept'))) : null,
      h('div', { class: 'bl-map' }, sheet, headings),
      table.rows.length ? h('p', { class: 'help' }, t('bb.imp.mapHelp')) : null,
      table.rows.length ? h('div', { class: 'bl-map' }, field('company', t('or.col.company')), field('po', t('or.col.number'), true), ...defs.map((d) => field(d.key, nameIn(d, lang)))) : null,
      file.more ? warn('at-import-more', t('bb.imp.more', { n: displayNumber(FILE_LIMITS.rows, lang) })) : null, result,
    ].filter(Boolean));
    recheck();
  }
  async function pick(part, value) {
    choice = { ...choice, [part]: value };
    readOpen = true;
    await read(file.sheet);
  }
  async function read(sheet = 0) {
    const mine = ++seq;
    say('');
    next.disabled = true;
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
    about.open = false;
    useTable();
  }
  const input = h('input', {
    type: 'file', id: 'at-import-file', class: 'input', 'data-testid': 'at-import-file', accept: '.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    onchange: async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > FILE_LIMITS.bytes) {
        clear(area);
        next.disabled = true;
        say(t('bb.imp.tooLarge', { mb: FILE_LIMITS.bytes / 1024 / 1024 }));
        return;
      }
      bytes = new Uint8Array(await f.arrayBuffer());
      choice = {};
      readOpen = null;
      await read();
    },
  });
  const m = openModal({
    title: t('at.imp.title'), testId: 'at-import-dialog', size: 'xl',
    content: h('div', { class: 'stack bb-dialog' }, h('p', null, t('at.imp.text')), template, h('div', { class: 'field' }, h('label', { for: 'at-import-file' }, t('bb.imp.file')), input), problem, area,
      h('p', { class: 'help' }, t('at.imp.local'))),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'at-import-cancel', onclick: () => m.close() }, t('g.cancel')), next],
  });
  return m;
}
