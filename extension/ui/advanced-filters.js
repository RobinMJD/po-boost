// Purchase orders' advanced filters (1.92, lib/po-filters.js): what each row says of a field, a filter in words, the
// dialog that sets them (one block per field, all applied together), and the row of those set, each removed on its own.
import { h, icon, debounce } from './dom.js';
import { openModal } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayDate, displayNumber, parseUserNumber } from '../lib/format.js';
import { fieldKind, isYesNo, opsOf, filterFields, appliesTo, stagesOfField, cleanFilter, cleanFilters, tooLong, valuesOf, valueKey } from '../lib/po-filters.js';
import { ownerOf, ownersOf } from '../lib/owner.js';
import { manualReceiptOf } from '../lib/auto-receipt.js';
import { budgetIdsOf, budgetNameOf } from './budgets-state.js';
import { COLUMNS, columnLabel } from './po-columns.js';
import { attributeOfColumn, attributeKindOf } from '../lib/stages.js';
import { personIn, periodRangeOf, periodLine } from '../lib/attribute-defs.js';
import { attributeRead, attributeText, attributeDef } from './attributes-state.js';
import { companyText } from './companies.js';
import { nameOfLogin } from './people.js';

export const fieldLabel = columnLabel;

// ---------------------------------------------------------------- what a row says

// Where a PO stands, as a code that does not change with the language, the month or the days left ("month.due",
// "phase.approval"), from its words' key (lib/lifecycle.js, lib/stages.js closedLife).
const STATE_AS = Object.freeze({
  'phase.approvalOf': 'phase.approval', 'phase.approvalLevel': 'phase.approval', 'phase.emailYou': 'phase.email',
  'month.dueSoon': 'month.due', 'month.dueSoonHours': 'month.due', 'month.dueSoonMinutes': 'month.due', 'month.missingLate': 'month.missing',
  'closed.finalNone': 'closed.final',
});
export function stateCode(life) {
  const key = String(life?.title?.key || '').replace(/^lc\./, '');
  if (key === 'phase.other') return `other.${String(life.title.params?.label || '').trim()}`;
  return STATE_AS[key] || key;
}
const STATE_OWN = new Set(['month.due', 'month.overdue', 'month.missing', 'month.received', 'month.notRequired', 'month.notStarted', 'closed.marked', 'closed.final']);
const stateText = (code) => (code.startsWith('other.') ? code.slice(6) || '—' : t(STATE_OWN.has(code) ? `af.st.${code}` : `lc.${code}`));

// `read` for lib/po-filters.js: the value the list's column has (ui/po-columns.js), with its name when it has one.
export function fieldReader(ctx) {
  const owners = ownersOf(ctx);
  return (field, r) => {
    const attribute = attributeOfColumn(field);
    if (attribute) return attributeRead(r.o, attribute);
    const kind = fieldKind(field);
    if (kind === 'state') return { v: stateCode(r.life) };
    if (field === 'owner') {
      const p = ownerOf(r.o, owners);
      return { v: p?.login || p?.name || '', words: p?.name || (p?.login ? nameOfLogin(p.login) : '') };
    }
    if (field === 'approver') return { v: r.life.who || [], words: (r.life.who || []).map((x) => nameOfLogin(x)).join(' ') };
    if (field === 'manualReceipt') {
      const m = manualReceiptOf(r.o);
      return { v: m == null ? '' : m ? 'yes' : 'no' };
    }
    if (field === 'budgetLine') {
      const ids = budgetIdsOf(r.o);
      return { v: ids, words: ids.map((id) => budgetNameOf(id)).join(' ') };
    }
    const v = COLUMNS[field].export.value(r);
    if (kind === 'person') return { v: v || '', words: v ? nameOfLogin(v) : '' };
    if (field === 'supplierCode') return { v: v || '', words: r.o.supplierName || '' };
    if (field === 'company') return { v: v || '', words: v ? companyText(ctx, v) : '' };
    return { v };
  };
}

// A value in words, wherever it comes from (a filter kept whose value no PO has now: from the value alone).
function valueText(ctx, field, value, attributeKind = null) {
  const attribute = attributeOfColumn(field);
  if (attribute) {
    if (isYesNo(field, attributeKind)) return t(value === 'yes' ? 'rp.yes' : 'rp.no');
    return attributeDef(attribute) ? attributeText(attribute, value) : attributeKind === 'person' ? personIn(value).name : attributeKind === 'period' ? periodLine(value, getLanguage()) : value;
  }
  const kind = fieldKind(field);
  if (kind === 'state') return stateText(value);
  if (kind === 'person') return nameOfLogin(value) || value;
  if (field === 'manualReceipt') return t(value === 'yes' ? 'rp.yes' : 'rp.no');
  if (field === 'company') return companyText(ctx, value) || value;
  if (field === 'budgetLine') return budgetNameOf(value) ? t('bb.idName', { id: value, name: budgetNameOf(value) }) : value;
  return value;
}

// A filter in words, without its field: "IT-01, IT-02 or 3 more", "from 1,000 to 5,000", "empty".
export function filterText(ctx, f, { max = 3 } = {}) {
  const lang = getLanguage();
  if (f.op === 'empty' || f.op === 'notEmpty' || ['unread', 'unverified'].includes(f.op)) return t(`af.d.${f.op}`);
  if (f.op === 'has' || f.op === 'hasNot') return t(`af.d.${f.op}`, { text: f.text });
  if (f.op === 'in' || f.op === 'notIn') {
    const names = f.values.slice(0, max).map((v) => valueText(ctx, f.field, v, f.kind)).join(', ');
    const left = f.values.length - max;
    const list = left > 0 ? tn('af.d.more', left, { list: names }) : names;
    return f.op === 'in' ? list : t('af.d.notIn', { list });
  }
  const number = fieldKind(f.field, f.kind) === 'number';
  const say = number ? (v) => displayNumber(v, lang, Number.isInteger(v) ? 0 : 2) : (v) => displayDate(v, lang);
  const [a, b] = number ? [f.min, f.max] : [f.from, f.to];
  if (a != null && b != null) return a === b ? say(a) : t('af.d.between', { from: say(a), to: say(b) });
  const of = number ? 'num' : 'date';
  return a != null ? t(`af.d.${of}From`, { from: say(a) }) : t(`af.d.${of}To`, { to: say(b) });
}
const stageNames = (field) => stagesOfField(field).map((id) => t(`or.stage.${id}`)).join(', ');

// ---------------------------------------------------------------- the row of those set

// Every filter set, in words: opened to change it, or removed. One on a field this tab does not have says so: it hides
// nothing here.
export function advancedChips(ctx, { filters, stage, onEdit, onRemove, onClear }) {
  if (!filters.length) return [];
  const chip = (f) => {
    const on = appliesTo(f, stage);
    const words = t('cp.line', { label: fieldLabel(f.field), value: filterText(ctx, f) });
    const said = on ? words : t('af.offChip', { filter: words });
    return h('span', { class: `af-chip${on ? '' : ' off'}`, 'data-testid': 'af-chip', 'data-field': f.field, 'data-on': on ? '1' : '0' },
      h('button', {
        type: 'button', class: 'af-chip-edit', 'data-testid': `af-edit-${f.field}`, 'aria-haspopup': 'dialog',
        title: on ? t('af.editTip', { filter: t('cp.line', { label: fieldLabel(f.field), value: filterText(ctx, f, { max: 40 }) }) }) : f.field === 'budgetLine' ? t('bb.filterOff') : attributeOfColumn(f.field) ? t('at.filterOff') : t('af.offTip', { stages: stageNames(f.field) }),
        onclick: () => onEdit(f.field),
      }, h('span', null, said)),
      h('button', { type: 'button', class: 'af-chip-x', 'data-testid': `af-remove-${f.field}`, title: t('af.remove', { filter: words }), 'aria-label': t('af.remove', { filter: words }), onclick: () => onRemove(f.field) }, icon('x', { size: 13 })));
  };
  return [h('span', { class: 'mk-filters-label' }, t('af.title')), ...filters.map(chip),
    filters.length > 1 ? h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'af-clear', onclick: () => onClear() }, t('af.clear')) : null].filter(Boolean);
}

// ---------------------------------------------------------------- the dialog

// How many values a list draws at once; the rest are found by typing.
const VALUES_DRAWN = 200;
const SEARCH_FROM = 9;

// `rowsFor(filters)`: the tab's POs with everything else the page filters on, and these filters. `field`: opened on it.
export function openAdvancedFilters(ctx, { stage, filters, rowsFor, onApply, field = null }) {
  const lang = getLanguage();
  const read = fieldReader(ctx);
  const byName = (a, b) => fieldLabel(a).localeCompare(fieldLabel(b), lang);
  const fields = [...filterFields(stage)].sort(byName);
  // Each block's filter as being set: { field, op, text, values: Set, min, max, from, to } (min and max as typed).
  const shownNumber = (v) => (v == null ? '' : lang === 'fr' ? String(v).replace('.', ',') : String(v));
  const opened = (f) => ({ field: f.field, kind: f.kind || attributeKindOf(f.field), op: f.op, text: f.text || '', values: new Set(f.values || []), min: shownNumber(f.min), max: shownNumber(f.max), from: f.from || '', to: f.to || '' });
  const blank = (id = '') => ({ field: id, kind: attributeKindOf(id), op: id ? opsOf(id)[0] : '', text: '', values: new Set(), min: '', max: '', from: '', to: '' });
  const others = filters.filter((f) => !appliesTo(f, stage));
  let kept = [...others];
  const blocks = [];
  const badNumber = (v) => String(v).trim() !== '' && !Number.isFinite(parseUserNumber(v, lang));
  const numberOf = (v) => (String(v).trim() === '' || badNumber(v) ? null : parseUserNumber(v, lang));
  const asFilter = (d) => (d.field ? cleanFilter({ field: d.field, ...(d.kind ? { kind: d.kind } : {}), op: d.op, text: d.text, values: [...d.values], ...(fieldKind(d.field, d.kind) === 'number' ? { min: numberOf(d.min), max: numberOf(d.max) } : { from: d.from, to: d.to }) }) : null);
  const now = (except = null) => blocks.filter((b) => b !== except).map((b) => asFilter(b.d)).filter(Boolean);

  const listEl = h('div', { class: 'af-blocks' });
  const offEl = h('div', { class: 'af-off' });
  const addBtn = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'af-add', onclick: () => { addBlock(blank()).fieldSel.focus(); } }, icon('plus', { size: 14 }), t('af.add'));
  const count = h('span', { class: 'af-count', role: 'status', 'data-testid': 'af-count' });
  const problem = h('div', { class: 'banner warn', role: 'alert', 'data-testid': 'af-too-long', hidden: true }, icon('alert'), h('div', { class: 'grow' }, t('af.tooLong')));
  const apply = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'af-apply', onclick: () => submit() }, t('af.apply'));
  const clearAll = h('button', {
    type: 'button', class: 'btn ghost', 'data-testid': 'af-dialog-clear',
    onclick: () => {
      for (const b of [...blocks]) b.el.remove();
      blocks.length = 0;
      kept = [];
      drawOff();
      addBlock(blank()).fieldSel.focus();
      changed();
    },
  }, t('af.clear'));

  // What the filters set so far leave of the list; the values each other block offers follow (counted among the POs the
  // other filters show).
  let dirtyFrom = null;
  const recount = debounce(() => {
    if (!modal.open) return;
    const n = rowsFor(now()).length;
    count.dataset.n = String(n);
    count.textContent = tn('af.match', n);
    for (const b of blocks) if (b !== dirtyFrom) b.refresh?.();
    dirtyFrom = null;
  }, 120);
  function changed(from = null) {
    dirtyFrom = from;
    const all = [...kept, ...now()];
    problem.hidden = !tooLong(all);
    apply.disabled = tooLong(all);
    clearAll.hidden = !all.length;
    addBtn.disabled = blocks.length >= fields.length;
    // A field already filtered on is not offered twice.
    const used = new Set(blocks.map((b) => b.d.field).filter(Boolean));
    for (const b of blocks) for (const o of b.fieldSel.options) o.disabled = !!o.value && o.value !== b.d.field && used.has(o.value);
    recount();
  }

  function addBlock(d) {
    const n = blocks.length ? Math.max(...blocks.map((b) => b.n)) + 1 : 1;
    const block = { d, n };
    const editor = h('div', { class: 'af-editor' });
    const opSel = h('select', { class: 'input af-op', 'aria-label': t('af.op'), 'data-testid': 'af-op', onchange: () => { d.op = opSel.value; drawEditor(); changed(block); } });
    const fieldSel = h('select', {
      class: 'input af-field', 'aria-label': t('af.field'), 'data-testid': 'af-field',
      onchange: () => {
        Object.assign(d, blank(fieldSel.value));
        drawOps();
        drawEditor();
        changed(block);
      },
    }, h('option', { value: '' }, t('af.choose')), ...fields.map((id) => h('option', { value: id }, fieldLabel(id))));
    fieldSel.value = d.field;
    const remove = h('button', {
      type: 'button', class: 'btn ghost sm icon-only', title: t('af.removeOne'), 'aria-label': t('af.removeOne'), 'data-testid': 'af-remove',
      onclick: () => {
        const i = blocks.indexOf(block);
        blocks.splice(i, 1);
        block.el.remove();
        (blocks[i] || blocks[i - 1])?.fieldSel.focus();
        if (!blocks.length) addBtn.focus();
        changed();
      },
    }, icon('x', { size: 16 }));

    function drawOps() {
      opSel.hidden = !d.field;
      opSel.replaceChildren(...opsOf(d.field, d.kind).map((op) => h('option', { value: op }, t(`af.op.${op}`))));
      opSel.value = d.op;
      block.el.dataset.field = d.field;
      block.el.setAttribute('aria-label', d.field ? fieldLabel(d.field) : t('af.new'));
    }
    function drawEditor() {
      block.refresh = null;
      const kind = fieldKind(d.field, d.kind);
      if (!d.field) return editor.replaceChildren();
      if (['unread', 'unverified'].includes(d.op)) return editor.replaceChildren(h('p', { class: 'af-hint' }, t(`af.hint.${d.op}`)));
      if (d.op === 'empty' || d.op === 'notEmpty') return editor.replaceChildren(h('p', { class: 'af-hint' }, t(d.field === 'currency' ? 'af.hint.currency' : 'af.hint.empty')));
      if (d.op === 'has' || d.op === 'hasNot') {
        const input = h('input', { class: 'input', value: d.text, maxLength: 300, 'aria-label': t('af.text'), placeholder: t('af.text'), 'data-testid': 'af-text', oninput: () => { d.text = input.value; changed(block); } });
        return editor.replaceChildren(...[input, d.field === 'number' ? h('p', { class: 'af-hint' }, t('af.hint.numbers')) : null].filter(Boolean));
      }
      if (d.op === 'in' || d.op === 'notIn') return drawValues();
      return drawRange(kind === 'number');
    }
    function drawRange(number) {
      const [lo, hi] = number ? ['min', 'max'] : ['from', 'to'];
      const one = (key) => {
        const id = `af-${n}-${key}`;
        const error = h('span', { class: 'error', id: `${id}-e`, hidden: true }, t('af.badNumber'));
        const input = h('input', {
          id, class: 'input', type: number ? 'text' : 'date', inputmode: number ? 'decimal' : null, value: d[key], 'data-testid': `af-${key}`, 'aria-describedby': `${id}-e`,
          oninput: () => {
            d[key] = input.value;
            const bad = number && badNumber(input.value);
            error.hidden = !bad;
            input.setAttribute('aria-invalid', String(bad));
            changed(block);
          },
        });
        return h('div', { class: 'field' }, h('label', { for: id }, t(`af.${key}`)), input, error);
      };
      editor.replaceChildren(h('div', { class: 'af-range' }, one(lo), one(hi)), h('p', { class: 'af-hint' }, t(d.field === 'waiting' ? 'af.hint.days' : fieldKind(d.field, d.kind) === 'period' ? 'af.hint.period' : 'af.hint.range')));
    }
    // The values the list holds, the most useful first (those ticked, then by name), each with its POs.
    function drawValues() {
      let q = '';
      const find = h('input', { class: 'input search', type: 'search', placeholder: t('af.find'), 'aria-label': t('af.findIn', { field: fieldLabel(d.field) }), 'data-testid': 'af-find', oninput: () => { q = find.value.trim().toLowerCase(); draw(); } });
      const box = h('div', { class: 'af-values', role: 'group', 'aria-label': fieldLabel(d.field), 'data-testid': 'af-values' });
      const note = h('p', { class: 'af-hint', 'data-testid': 'af-values-note' });
      const tick = (values, on) => {
        const have = new Map([...d.values].map((v) => [valueKey(v), v]));
        for (const v of values) {
          if (on && !have.has(valueKey(v))) d.values.add(v);
          else if (!on && have.has(valueKey(v))) d.values.delete(have.get(valueKey(v)));
        }
        changed(block);
      };
      const tickAll = h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'af-all', onclick: () => { tick(found().map((x) => x.value), true); draw(); } }, h('span'));
      const tickNone = h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'af-none', onclick: () => { d.values.clear(); changed(block); draw(); } }, t('af.none'));
      // Periods in the order of their dates; any other value by its name.
      const monthsOf = (x) => { const p = fieldKind(d.field, d.kind) === 'period' ? periodRangeOf(x.value) : null; return p ? `${p.from}|${p.to}` : ''; };
      let items = [];
      let none = 0;
      let unread = 0;
      let unverified = 0;
      // Those ticked when the list was read stay first; ticking one does not move it.
      function load() {
        const got = valuesOf(rowsFor(now(block)), d.field, read);
        none = got.none;
        unread = got.unread;
        unverified = got.unverified;
        const have = new Set(got.values.map((x) => valueKey(x.value)));
        const ticked = new Set([...d.values].map(valueKey));
        const missing = [...d.values].filter((v) => !have.has(valueKey(v))).map((value) => ({ value, words: '', n: 0 }));
        // A PO's yes or no: both offered.
        if (isYesNo(d.field, d.kind)) for (const value of ['yes', 'no']) if (!have.has(value) && !ticked.has(value)) missing.push({ value, words: '', n: 0 });
        items = [...got.values, ...missing].map((x) => {
          const label = valueText(ctx, d.field, x.value, d.kind);
          const person = fieldKind(d.field) === 'person';
          const extra = person ? (valueKey(label) === valueKey(x.value) ? '' : x.value) : d.field === 'supplierCode' ? x.words : '';
          return { ...x, label: person && x.words ? x.words : label, extra, first: ticked.has(valueKey(x.value)), text: `${label} ${x.value} ${x.words}`.replace(/\u00a0/g, ' ').toLowerCase() };
        }).sort((a, b) => b.first - a.first || monthsOf(a).localeCompare(monthsOf(b)) || a.label.localeCompare(b.label, lang, { numeric: true }));
      }
      const found = () => (q ? items.filter((x) => x.text.includes(q)) : items);
      function draw() {
        const ticked = new Set([...d.values].map(valueKey));
        const list = found();
        const top = box.scrollTop;
        box.replaceChildren(...list.slice(0, VALUES_DRAWN).map((x) => {
          const cb = h('input', { type: 'checkbox', checked: ticked.has(valueKey(x.value)), 'data-testid': 'af-value', 'data-value': x.value, onchange: () => { tick([x.value], cb.checked); said(); } });
          return h('label', { class: 'af-value' }, cb, h('span', { class: 'nm' }, x.label, x.extra ? h('span', { class: 'muted' }, ` ${x.extra}`) : null), h('span', { class: 'n' }, String(x.n)));
        }));
        if (!list.length) box.append(h('p', { class: 'af-hint' }, t(q ? 'af.noValue' : 'af.noValues')));
        box.scrollTop = top;
        tickAll.lastChild.textContent = q ? t('af.allFound', { n: list.length }) : t('af.all');
        tickAll.hidden = !list.length;
        said();
      }
      function said() {
        const left = found().length - VALUES_DRAWN;
        note.textContent = [d.values.size ? tn('af.ticked', d.values.size) : '', left > 0 ? t('af.moreValues', { n: left }) : '', none ? tn('af.without', none) : '', unread ? tn('af.unread', unread) : '', unverified ? tn('af.unverified', unverified) : ''].filter(Boolean).join(' · ');
        tickNone.hidden = !d.values.size;
      }
      load();
      find.hidden = items.length < SEARCH_FROM;
      draw();
      block.refresh = () => { load(); find.hidden = items.length < SEARCH_FROM && !q; draw(); };
      editor.replaceChildren(h('div', { class: 'af-values-head' }, find, tickAll, tickNone), box, note);
    }

    block.el = h('div', { class: 'af-block', role: 'group', 'data-testid': 'af-block' }, h('div', { class: 'af-block-head' }, fieldSel, opSel, remove), editor);
    block.fieldSel = fieldSel;
    block.focus = () => (editor.querySelector('input:not([hidden])') || fieldSel).focus();
    blocks.push(block);
    listEl.append(block.el);
    drawOps();
    drawEditor();
    return block;
  }

  // Filters on fields this tab does not have: they stay, for the tabs that have them.
  function drawOff() {
    offEl.hidden = !kept.length;
    offEl.replaceChildren(...(kept.length ? [h('p', { class: 'af-hint' }, t('af.offNote')), ...kept.map((f) => {
      const words = t('cp.line', { label: fieldLabel(f.field), value: filterText(ctx, f) });
      return h('div', { class: 'af-off-row', 'data-testid': 'af-off', 'data-field': f.field }, h('span', { class: 'grow' }, words, h('span', { class: 'muted' }, ` · ${t('af.offTip', { stages: stageNames(f.field) })}`)),
        h('button', { type: 'button', class: 'btn ghost sm icon-only', title: t('af.remove', { filter: words }), 'aria-label': t('af.remove', { filter: words }), onclick: () => { kept = kept.filter((x) => x !== f); drawOff(); changed(); addBtn.focus(); } }, icon('x', { size: 16 })));
    })] : []));
  }

  function submit() {
    const wrong = listEl.querySelector('[aria-invalid="true"]');
    if (wrong) {
      wrong.focus();
      return;
    }
    const next = cleanFilters([...kept, ...now()]);
    modal.close();
    onApply(next);
  }

  const modal = openModal({
    title: t('af.title'), size: 'lg', testId: 'advanced-filters',
    content: h('form', { class: 'af-form', novalidate: true, onsubmit: (e) => { e.preventDefault(); if (!apply.disabled) submit(); } },
      h('p', { class: 'af-intro' }, t('af.intro', { stage: t(`or.stage.${stage}`) })), problem, listEl, offEl, addBtn,
      // Enter in a field applies.
      h('button', { type: 'submit', hidden: true, tabindex: '-1' })),
    footer: [clearAll, count, h('button', { type: 'button', class: 'btn', 'data-testid': 'af-cancel', onclick: () => modal.close() }, t('g.cancel')), apply],
  });
  for (const f of filters.filter((x) => appliesTo(x, stage))) addBlock(opened(f));
  if (!blocks.length) addBlock(blank());
  drawOff();
  changed();
  setTimeout(() => {
    const at = field && blocks.find((b) => b.d.field === field);
    if (at) {
      at.el.scrollIntoView({ block: 'nearest' });
      at.focus();
    } else blocks[0].fieldSel.focus();
  }, 0);
  return modal;
}
