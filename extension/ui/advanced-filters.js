// Purchase orders' advanced filters (1.92; by kind of value, 1.97; lib/po-filters.js): the dialog that sets them (one
// block per field, all applied together), and the row of those set, each removed on its own. Their words: filter-words.js.
import { h, icon, debounce } from './dom.js';
import { openModal } from './components.js';
import { pickList, textList } from './list-field.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayDate, parseUserNumber } from '../lib/format.js';
import {
  fieldKind, filterFields, appliesTo, stagesOfField, cleanFilters, tooLong, valuesOf, valueKey, choicesOf, choiceOf, filterAs, groupOfField, testOf, problemOf, isPattern, daysOn,
  FIELD_GROUPS, FILTER_LIMITS, MAX_DAYS, ME, NEGATIVE,
} from '../lib/po-filters.js';
import { attributeOfColumn, attributeKindOf } from '../lib/stages.js';
import { periodRangeOf, periodValue, periodLine } from '../lib/attribute-defs.js';
import { attributeDef } from './attributes-state.js';
import { fieldLabel, fieldReader, filterEnv, filterSentence, filterText, filterPeriodText, valueText, choiceLabel, problemText } from './filter-words.js';

export { fieldLabel, fieldReader, filterEnv, filterText };

const stageNames = (field) => stagesOfField(field).map((id) => t(`or.stage.${id}`)).join(', ');

// ---------------------------------------------------------------- the row of those set

// Every filter set, in words: opened to change it, or removed. One on a field this tab does not have says so: it hides
// nothing here.
export function advancedChips(ctx, { filters, stage, onEdit, onRemove, onClear }) {
  if (!filters.length) return [];
  const env = filterEnv(ctx);
  const chip = (f) => {
    const why = problemText(f);
    const on = !why && appliesTo(f, stage);
    const words = filterSentence(ctx, f, { env });
    const full = filterSentence(ctx, f, { env, max: 40 });
    const said = why ? t('af.notApplied', { filter: words }) : on ? words : t('af.offChip', { filter: words });
    const title = why ? `${full}. ${why}` : on ? t('af.editTip', { filter: full }) : f.field === 'budgetLine' ? t('bb.filterOff') : attributeOfColumn(f.field) ? t('at.filterOff') : t('af.offTip', { stages: stageNames(f.field) });
    return h('span', { class: `af-chip${on ? '' : ' off'}${why ? ' bad' : ''}`, 'data-testid': 'af-chip', 'data-field': f.field, 'data-on': on ? '1' : '0', 'data-problem': problemOf(f) },
      h('button', { type: 'button', class: 'af-chip-edit', 'data-testid': `af-edit-${f.field}`, 'aria-haspopup': 'dialog', title, onclick: () => onEdit(f.field) }, why ? icon('alert', { size: 13 }) : null, h('span', null, said)),
      h('button', { type: 'button', class: 'af-chip-x', 'data-testid': `af-remove-${f.field}`, title: t('af.remove', { filter: words }), 'aria-label': t('af.remove', { filter: words }), onclick: () => onRemove(f.field) }, icon('x', { size: 13 })));
  };
  return [h('span', { class: 'mk-filters-label' }, t('af.title')), ...filters.map(chip),
    filters.length > 1 ? h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'af-clear', onclick: () => onClear() }, t('af.clear')) : null].filter(Boolean);
}

// ---------------------------------------------------------------- the dialog

// `rowsFor(filters)`: the tab's POs with everything else the page filters on, and these filters. `field`: opened on it.
// On the invoices page (stage 'invoices', 1.98) the rows are invoices, and `offered` lists the fields they have.
export function openAdvancedFilters(ctx, { stage, filters, rowsFor, onApply, field = null, offered = filterFields(stage) }) {
  const lang = getLanguage();
  const read = fieldReader(ctx);
  const env = filterEnv(ctx);
  const words = (key) => (stage === 'invoices' ? `inv.${key}` : key);
  const byName = (a, b) => FIELD_GROUPS.indexOf(groupOfField(a)) - FIELD_GROUPS.indexOf(groupOfField(b)) || fieldLabel(a).localeCompare(fieldLabel(b), lang);
  const fields = [...offered].sort(byName);
  const several = (d) => !attributeOfColumn(d.field) || attributeDef(attributeOfColumn(d.field))?.multiple !== false;
  const choices = (d) => choicesOf(d.field, d.kind, { ...(several(d) ? {} : { several: false }), fyStart: env.fyStart, now: d.choice });
  // Each block's filter as being set: { field, kind, choice (lib/po-filters.js choicesOf), text, matchCase, values: Set, one,
  // min, max, from, to, days } (the numbers as typed).
  const shownNumber = (v) => (v == null ? '' : lang === 'fr' ? String(v).replace('.', ',') : String(v));
  const blank = (id = '') => {
    const d = { field: id, kind: attributeKindOf(id), choice: '', text: '', matchCase: false, values: new Set(), one: '', min: '', max: '', from: '', to: '', days: '30' };
    d.choice = id ? choices(d)[0].id : '';
    return d;
  };
  const opened = (f) => {
    const choice = choiceOf(f);
    const one = f.op === 'ne' ? f.value : choice === 'between' ? null : f.min ?? f.max ?? null;
    return {
      ...blank(), field: f.field, kind: f.kind || attributeKindOf(f.field), choice, text: f.text || '', matchCase: !!f.matchCase, values: new Set(f.values || []),
      one: one != null ? shownNumber(one) : (choice !== 'between' && (f.from || f.to)) || '', min: shownNumber(f.min), max: shownNumber(f.max), from: f.from || '', to: f.to || '', days: String(f.days || 30),
    };
  };
  // Kept as they are, listed under the blocks: those on fields this tab does not have, and those this version does not know.
  const apart = (f) => !appliesTo(f, stage) || problemOf(f) === 'unknown';
  let kept = filters.filter(apart);
  const blocks = [];
  const badNumber = (v) => String(v).trim() !== '' && !Number.isFinite(parseUserNumber(v, lang));
  const badDays = (v) => !(/^\s*\d{1,4}\s*$/.test(v) && Number(v) >= 1 && Number(v) <= MAX_DAYS);
  const numberOf = (v) => (String(v).trim() === '' || badNumber(v) ? null : parseUserNumber(v, lang));
  const asFilter = (d) => {
    if (!d.field) return null;
    const number = fieldKind(d.field, d.kind) === 'number';
    return filterAs(d.choice, {
      field: d.field, kind: d.kind, text: d.text, matchCase: d.matchCase, values: [...d.values], days: badDays(d.days) ? null : Number(d.days),
      one: number ? numberOf(d.one) : d.one, min: numberOf(d.min), max: numberOf(d.max), from: d.from, to: d.to,
    });
  };
  const now = (except = null) => blocks.filter((b) => b !== except).map((b) => asFilter(b.d)).filter(Boolean);
  const refused = () => blocks.some((b) => { const f = asFilter(b.d); return isPattern(f) && !!problemOf(f); });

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
    const n = refused() ? null : rowsFor(now()).length;
    count.dataset.n = n == null ? '' : String(n);
    count.textContent = n == null ? t('af.fixFirst') : tn(words('af.match'), n);
    for (const b of blocks) {
      if (b !== dirtyFrom) b.refresh?.();
      b.live?.();
    }
    dirtyFrom = null;
  }, 120);
  function changed(from = null) {
    dirtyFrom = from;
    const all = [...kept, ...now()];
    problem.hidden = !tooLong(all);
    apply.disabled = tooLong(all);
    clearAll.hidden = !all.length;
    addBtn.disabled = blocks.length >= fields.length;
    for (const b of blocks) b.fieldSel.refresh();
    recount();
  }
  // A field already filtered on is not offered twice.
  const taken = (d, id) => id !== d.field && (blocks.some((b) => b.d.field === id) || kept.some((f) => f.field === id));
  const fieldOptions = (d) => fields.map((id) => ({ value: id, label: fieldLabel(id), group: t(`af.fields.${groupOfField(id)}`), disabled: taken(d, id) }));

  function addBlock(d) {
    const n = blocks.length ? Math.max(...blocks.map((b) => b.n)) + 1 : 1;
    const block = { d, n };
    const editor = h('div', { class: 'af-editor' });
    const opSel = pickList({ cls: 'af-op', label: t('af.op'), testId: 'af-op', onChange: (v) => { d.choice = v; drawEditor(); changed(block); } });
    const fieldSel = pickList({
      cls: 'af-field', label: t('af.field'), testId: 'af-field', placeholder: t('af.choose'), value: d.field, options: () => fieldOptions(d),
      onChange: (v) => {
        Object.assign(d, blank(v));
        drawOps();
        drawEditor();
        changed(block);
      },
    });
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
      opSel.el.hidden = !d.field;
      opSel.setOptions(d.field ? choices(d).map(({ id, group }) => ({ value: id, label: choiceLabel(d.field, d.kind, id), group: group ? t(`af.g.${group}`) : null })) : []);
      opSel.value = d.choice;
      block.el.dataset.field = d.field;
      block.el.setAttribute('aria-label', d.field ? fieldLabel(d.field) : t('af.new'));
      remove.setAttribute('aria-label', d.field ? t('af.remove', { filter: fieldLabel(d.field) }) : t('af.removeOne'));
    }
    const hint = (key, params) => h('p', { class: 'af-hint' }, t(`af.hint.${key}`, params));
    const attribute = () => !!attributeOfColumn(d.field);
    // Said of the choices that leave out: a PO with nothing there passes them.
    const negative = () => (NEGATIVE.includes(d.choice) ? hint(attribute() ? 'negativeAttr' : 'negative') : null);
    const draw = (...nodes) => editor.replaceChildren(...nodes.filter(Boolean));
    function drawEditor() {
      block.refresh = null;
      block.live = null;
      const kind = fieldKind(d.field, d.kind);
      const { choice } = d;
      if (!d.field) return draw();
      if (choice === 'unread' || choice === 'unverified') return draw(hint(choice));
      if (choice === 'empty') return draw(stage === 'invoices' ? h('p', { class: 'af-hint' }, t('inv.af.hint.empty')) : hint(d.field === 'currency' ? 'currency' : attribute() ? 'none' : 'empty'));
      if (choice === 'notEmpty' || choice === 'yes' || choice === 'no') return draw();
      if (choice === 're' || choice === 'notRe') return drawPattern();
      if (['has', 'hasNot', 'is'].includes(choice) || (choice === 'starts' && kind === 'text')) return drawText();
      if (choice.startsWith('rel-')) return drawRelative();
      if (kind === 'period') return ['running', 'over', 'coming'].includes(choice) ? draw(hint('now')) : ['single', 'several'].includes(choice) ? draw() : drawPeriods();
      if (kind !== 'number' && kind !== 'date') return drawValues();
      return drawRange(kind === 'number');
    }
    // The words that start or make up the values the list holds, suggested as one types; any text is accepted.
    function drawText() {
      let options = null;
      const suggested = () => {
        options ||= valuesOf(rowsFor(now(block)), d.field, read).values.map((x) => ({ value: x.words || valueText(ctx, d.field, x.value, d.kind), n: x.n }))
          .sort((x, y) => y.n - x.n || x.value.localeCompare(y.value, lang, { numeric: true })).map((x) => ({ value: x.value, label: x.value, count: x.n }));
        return options;
      };
      const field = textList({
        testId: 'af-text', label: t('af.text'), placeholder: t('af.text'), value: d.text, options: suggested, attrs: { maxLength: FILTER_LIMITS.text },
      });
      field.input.addEventListener('input', () => { d.text = field.input.value; changed(block); });
      block.refresh = () => { options = null; };
      draw(field.el, d.field === 'number' ? hint('numbers') : null, negative());
    }
    // A pattern: checked as one types, with how many POs it finds and a few of them; how to write one, on demand.
    function drawPattern() {
      const id = `af-${n}-re`;
      const error = h('p', { class: 'error', id: `${id}-e`, role: 'alert', 'data-testid': 'af-re-error', hidden: true });
      const found = h('p', { class: 'af-hint', id: `${id}-f`, 'data-testid': 'af-re-found' });
      const input = h('input', {
        id, class: 'input af-pattern', value: d.text, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': t('af.re.label'), placeholder: '^CC-TEST', 'aria-describedby': `${id}-e ${id}-f`, 'data-testid': 'af-text',
        oninput: () => { d.text = input.value; check(); changed(block); },
      });
      const matchCase = h('input', { type: 'checkbox', checked: d.matchCase, 'data-testid': 'af-case', onchange: () => { d.matchCase = matchCase.checked; check(); changed(block); } });
      const check = () => {
        const f = asFilter(d);
        const why = f ? problemText(f) : '';
        error.hidden = !why;
        error.textContent = why;
        input.setAttribute('aria-invalid', String(!!why));
        if (why || !f) found.textContent = '';
      };
      const examples = [['^CC-TEST', 'ex1'], ['\\b2027\\b', 'ex2'], ['licen[cs]e', 'ex3'], ['^(?!.*2026)', 'ex4'], ['(cloud|hosting)$', 'ex5']];
      const help = h('details', { class: 'af-re-help', 'data-testid': 'af-re-help' }, h('summary', null, t('af.re.help')),
        h('p', null, t('af.re.help1')),
        h('dl', null, ...examples.flatMap(([code, key]) => [h('dt', null, h('code', null, code)), h('dd', null, t(`af.re.${key}`))])),
        h('p', null, t(words('af.re.help2'))));
      // Among the rows already loaded, by this filter alone: nothing more is read. A PO is shown by the text that passes.
      block.live = () => {
        const f = asFilter(d);
        if (!f || problemOf(f)) { found.textContent = ''; found.dataset.n = ''; return; }
        const passes = testOf(f, env);
        const like = testOf({ ...f, op: 're' }, env);
        const said = new Set();
        let total = 0;
        for (const r of rowsFor([])) {
          const x = read(d.field, r);
          if (!passes(x)) continue;
          total += 1;
          if (said.size > 2) continue;
          const texts = [x.words, x.v].flat().filter((y) => y != null && y !== '').map(String);
          const shown = f.op === 're' ? texts.find((v) => like({ v })) : texts[0];
          if (shown) said.add(shown.length > 60 ? `${shown.slice(0, 59)}…` : shown);
        }
        found.dataset.n = String(total);
        found.textContent = said.size ? tn(words('af.re.found'), total, { list: [...said].join(' · ') }) : tn(words('af.re.foundBare'), total);
      };
      draw(h('div', { class: 'af-re-row' }, input, h('label', { class: 'check' }, matchCase, h('span', null, t('af.re.case')))), error, found, help);
      check();
    }
    // Days counted from today: which ones they are now.
    function drawRelative() {
      const note = h('p', { class: 'af-hint', 'data-testid': 'af-relative' });
      const when = d.choice.slice(4);
      const said = () => {
        const f = asFilter(d);
        if (!f) { note.textContent = ''; return; }
        const { from, to } = daysOn(f, env);
        const params = { from: from && displayDate(from, lang), to: to && displayDate(to, lang) };
        note.textContent = t(`af.hint.${!from ? 'relUntil' : !to ? 'relFrom' : from === to ? 'relDay' : 'relDays'}`, params);
      };
      said();
      if (when !== 'last' && when !== 'next') return draw(note);
      return draw(typed('days', { bad: badDays, wrong: t('af.badDays', { max: MAX_DAYS }), label: t('af.daysN'), mode: 'numeric', then: said }), note);
    }
    // One value typed: a number, a day, or how many days.
    function typed(key, { bad = null, wrong = '', label, shown = true, type = 'text', mode = null, then = null }) {
      const id = `af-${n}-${key}`;
      const error = h('span', { class: 'error', id: `${id}-e`, role: 'alert', hidden: true }, wrong);
      const input = h('input', {
        id, class: 'input', type, inputmode: mode, value: d[key], 'data-testid': `af-${key}`, 'aria-describedby': `${id}-e`, 'aria-label': shown ? null : label,
        oninput: () => {
          d[key] = input.value;
          const isBad = !!bad?.(input.value);
          error.hidden = !isBad;
          input.setAttribute('aria-invalid', String(isBad));
          then?.();
          changed(block);
        },
      });
      return h('div', { class: 'field af-one' }, shown ? h('label', { for: id }, label) : null, input, error);
    }
    function drawRange(number) {
      const as = number ? { bad: badNumber, wrong: t('af.badNumber'), mode: 'decimal' } : { type: 'date' };
      const inDays = d.field === 'waiting';
      if (d.choice !== 'between') return draw(typed('one', { ...as, label: t(number ? 'af.one' : 'af.day'), shown: false }), inDays ? hint('inDays') : null, negative());
      return draw(h('div', { class: 'af-range' }, ...(number ? ['min', 'max'] : ['from', 'to']).map((key) => typed(key, { ...as, label: t(`af.${key}`) }))), hint(inDays ? 'days' : 'range'));
    }
    // The values the list holds, those chosen first, then by name, each with its POs; the user first of the people; an
    // attribute's own list too, whatever the POs hold.
    function drawValues() {
      const note = h('p', { class: 'af-hint', 'data-testid': 'af-values-note' });
      const person = fieldKind(d.field, d.kind) === 'person';
      let got = null;
      // Those chosen when the list was read come first; choosing one does not move it.
      function load() {
        got = valuesOf(rowsFor(now(block)), d.field, read);
        const seen = new Map(got.values.map((x) => [valueKey(x.value), x]));
        // A value kept in another case is the one the list has.
        d.values = new Set([...d.values].map((v) => seen.get(valueKey(v))?.value || v));
        const missing = new Set([...d.values].filter((v) => v !== ME && !seen.has(valueKey(v))));
        if (attribute()) for (const x of attributeDef(attributeOfColumn(d.field))?.values || []) if (!seen.has(valueKey(x.value))) missing.add(x.value);
        const me = person && (env.knowsMe || d.values.has(ME)) ? [{ value: ME, label: t('af.me'), count: got.values.reduce((sum, x) => sum + (env.isMe(x.value) ? x.n : 0), 0) }] : [];
        return [...me, ...[...got.values, ...[...missing].map((value) => ({ value, words: '', n: 0 }))].map((x) => {
          const label = person && x.words ? x.words : valueText(ctx, d.field, x.value, d.kind);
          return {
            value: x.value, label, count: x.n, words: `${x.value} ${x.words}`, first: d.values.has(x.value),
            hint: person ? (valueKey(label) === valueKey(x.value) ? '' : x.value) : d.field === 'supplierCode' ? x.words : '',
          };
        }).sort((x, y) => y.first - x.first || x.label.localeCompare(y.label, lang, { numeric: true }))];
      }
      const values = pickList({
        testId: 'af-values', multiple: true, label: fieldLabel(d.field), placeholder: t('af.values'), empty: t(words('af.noValues')), clearable: true, options: load(), value: [...d.values],
        nameOf: (v) => valueText(ctx, d.field, v, d.kind), onChange: (list) => { d.values = new Set(list); changed(block); },
      });
      const said = () => { note.textContent = withoutText(got); };
      said();
      block.refresh = () => { values.setOptions(load()); said(); };
      draw(values.el, note, negative());
    }
    const withoutText = (got) => [got.none ? tn(words('af.without'), got.none) : '', got.unread ? tn('af.unread', got.unread) : '', got.unverified ? tn('af.unverified', got.unverified) : ''].filter(Boolean).join(' · ');
    // The periods to compare with: those that move with time, the ranges the POs have, then years, halves, quarters and
    // months around today and the POs' own; any other one typed. Each with the POs it would show on its own.
    function drawPeriods() {
      const note = h('p', { class: 'af-hint', 'data-testid': 'af-values-note' });
      const single = d.choice === 'before' || d.choice === 'after';
      if (single) d.values = new Set([...d.values].slice(0, 1));
      const op = d.choice === 'notTouch' ? 'touch' : d.choice;
      let got = null;
      function load() {
        got = valuesOf(rowsFor(now(block)), d.field, read);
        const known = got.values.map((x) => ({ ...x, range: periodRangeOf(x.value) })).filter((x) => x.range);
        const countOf = (value) => { const test = testOf({ field: d.field, kind: d.kind, op, values: [value] }, env); return known.reduce((sum, x) => sum + (test({ v: x.value }) ? x.n : 0), 0); };
        const year = Number(env.today.slice(0, 4));
        const years = new Set([-2, -1, 0, 1, 2, 3].map((by) => year + by));
        for (const { range } of known) for (let y = Number(range.from.slice(0, 4)); y <= Number(range.to.slice(0, 4)); y += 1) years.add(y);
        const all = [...years].sort((a, b) => a - b);
        const each = (list) => all.flatMap((y) => list.map((part) => periodValue(part ? `${y} ${part}` : String(y))));
        const groups = [
          ['relative', ['@year', '@year+1', '@quarter', '@quarter+1', ...(env.fyStart === 1 ? [] : ['@fy', '@fy+1'])]],
          ['ranges', []],
          ['years', each([''])], ['halves', each(['H1', 'H2'])], ['quarters', each(['Q1', 'Q2', 'Q3', 'Q4'])],
          ['months', each(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])],
        ];
        const listedAlready = new Set(groups.flatMap(([, values]) => values));
        const others = [...new Set([...known.map((x) => periodValue(x.value)), ...d.values])].filter((v) => !listedAlready.has(v));
        groups[1][1] = others.sort((a, b) => (periodRangeOf(a)?.from || '').localeCompare(periodRangeOf(b)?.from || '') || a.localeCompare(b));
        return groups.flatMap(([group, values]) => values.map((value) => {
          const label = filterPeriodText(value, env);
          return { value, label: group === 'relative' ? label.charAt(0).toLocaleUpperCase(lang) + label.slice(1) : label, short: label, words: value, count: countOf(value), group: t(`af.pg.${group}`) };
        }));
      }
      const custom = (text) => {
        const range = periodRangeOf(text);
        const value = range && periodValue(text);
        return value ? { value, label: t('lf.add', { text: periodLine(value, lang) }), short: periodLine(value, lang) } : null;
      };
      const values = pickList({
        testId: 'af-values', multiple: !single, label: fieldLabel(d.field), placeholder: t(single ? 'af.period' : 'af.periods'), clearable: true, all: false, options: load(), value: single ? [...d.values][0] || '' : [...d.values],
        custom, nameOf: (v) => filterPeriodText(v, env), onChange: (v) => { d.values = new Set([v].flat().filter(Boolean)); changed(block); },
      });
      const said = () => { note.textContent = withoutText(got); };
      said();
      block.refresh = () => { values.setOptions(load()); said(); };
      draw(values.el, note, hint(single ? 'onePeriod' : d.choice === 'within' ? 'within' : 'periods'), negative());
    }

    block.el = h('div', { class: 'af-block', role: 'group', 'data-testid': 'af-block' }, h('div', { class: 'af-block-head' }, fieldSel.el, opSel.el, remove), editor);
    block.fieldSel = fieldSel;
    block.focus = () => (editor.querySelector('input:not(.lp-find), .lf-field') || fieldSel).focus();
    blocks.push(block);
    listEl.append(block.el);
    drawOps();
    drawEditor();
    return block;
  }

  // Those kept apart: on fields this tab does not have (they stay, for the tabs that have them), and those this version
  // does not know (they stay too, for the PO Boost that does).
  function drawOff() {
    const unknown = kept.filter((f) => problemOf(f) === 'unknown');
    const row = (f, why) => {
      const words = filterSentence(ctx, f, { env });
      return h('div', { class: 'af-off-row', 'data-testid': 'af-off', 'data-field': f.field, 'data-problem': problemOf(f) }, h('span', { class: 'grow' }, words, h('span', { class: 'muted' }, ` · ${why}`)),
        h('button', { type: 'button', class: 'btn ghost sm icon-only', title: t('af.remove', { filter: words }), 'aria-label': t('af.remove', { filter: words }), onclick: () => { kept = kept.filter((x) => x !== f); drawOff(); changed(); addBtn.focus(); } }, icon('x', { size: 16 })));
    };
    const part = (list, note, why) => (list.length ? [h('p', { class: 'af-hint' }, t(note)), ...list.map((f) => row(f, why(f)))] : []);
    offEl.hidden = !kept.length;
    offEl.replaceChildren(...part(kept.filter((f) => !unknown.includes(f)), 'af.offNote', (f) => t('af.offTip', { stages: stageNames(f.field) })), ...part(unknown, 'af.unknownNote', problemText));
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
      h('p', { class: 'af-intro' }, t(words('af.intro'), { stage: t(`or.stage.${stage}`) })), problem, listEl, offEl, addBtn,
      // Enter in a field applies.
      h('button', { type: 'submit', hidden: true, tabindex: '-1' })),
    footer: [clearAll, count, h('button', { type: 'button', class: 'btn', 'data-testid': 'af-cancel', onclick: () => modal.close() }, t('g.cancel')), apply],
  });
  for (const f of filters.filter((x) => !apart(x))) addBlock(opened(f));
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
