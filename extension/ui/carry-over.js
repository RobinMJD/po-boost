// The one dialog in front of every copy and renewal (1.100): what the PO or draft holds, each field and line ticked, so
// that only what is wanted goes to the new PO. Templates and "Like last time" stay one click. Nothing is saved or sent.
import { h, icon } from './dom.js';
import { openModal } from './components.js';
import { companyText } from './companies.js';
import { applyCarry, carriedDetails, carriedFields, carriedLines, leftOutNeed, tickedDetails, yearsLeftOut } from '../lib/carry.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayMoney, displayNumber, lineTotal } from '../lib/format.js';

const FIELD_LABELS = { company: 'f.company', supplier: 'f.supplier', description: 'f.description', department: 'f.department', nature: 'f.nature', headerNote: 'f.headerNote', linesSplit: 'np.split.check' };
const DETAIL_LABELS = { item: 'cy.item', reference: 'f.reference', description: 'f.lineDescription', quantity: 'f.quantity', unit: 'f.unit', unitPrice: 'f.unitPrice', budgetYear: 'f.budgetYear' };

// The company a new PO would get (app.js startNewDraft).
const ownCompany = (ctx) => ctx.service.state.user?.company || ctx.service.company || ctx.settings.company || '';

// Asks what to carry into `draft` (the new one, not yet saved); `before`: what it was renewed from, to show what changes.
// Resolves to the draft with only what was chosen, or null when canceled.
export function chooseCarry(ctx, draft, { before = null } = {}) {
  const fields = carriedFields(draft);
  const lines = carriedLines(draft);
  if (!fields.length && !lines.length) return Promise.resolve(draft);
  const lang = getLanguage();
  const chosen = { fields: new Set(fields), lines: new Set(lines), details: new Set(tickedDetails(draft)) };
  const locked = new Set(draft.company && draft.company === ownCompany(ctx) ? ['company'] : []);
  const boxes = [];

  const changed = (was, now) => (before && was != null && was !== '' && String(was) !== String(now ?? '')
    ? h('span', { class: 'cy-change' }, h('s', null, String(was)), ' → ', String(now ?? '—'))
    : now);
  const textOf = (id) => {
    if (id === 'company') return companyText(ctx, draft.company);
    if (id === 'linesSplit') return t(`np.split.${draft.linesSplit}`);
    return ['supplier', 'department', 'nature'].includes(id) ? draft[id].label || draft[id].code : changed(before?.[id], draft[id]);
  };
  const needOf = (id) => (id === 'linesSplit' && yearsLeftOut(draft, chosen.details) ? 'budgetYear' : leftOutNeed(draft, id, chosen.fields));

  // A box for `set`/`id`; `need()`: the field left out that takes this one with it, or ''.
  function box(set, id, content, { need = () => '', testId } = {}) {
    const input = h('input', { type: 'checkbox', checked: set.has(id), 'data-testid': testId, disabled: set === chosen.fields && locked.has(id) });
    const why = h('span', { class: 'cy-why help', hidden: true });
    input.addEventListener('change', () => {
      if (input.checked) set.add(id); else set.delete(id);
      paint();
    });
    const row = h('label', { class: 'cy-row' }, input, h('span', { class: 'cy-body' }, content, why));
    boxes.push({ set, id, input, why, row, need });
    return row;
  }

  const count = h('span', { class: 'muted cy-count' });
  function paint() {
    for (const b of boxes) {
      const lost = b.need();
      b.input.disabled = !!lost || (b.set === chosen.fields && locked.has(b.id));
      b.input.checked = !lost && b.set.has(b.id);
      b.why.hidden = !lost && !(b.set === chosen.fields && locked.has(b.id));
      b.why.textContent = lost ? t(`cy.needs.${lost}`) : locked.has(b.id) && b.set === chosen.fields ? t('cy.ownCompany') : '';
      b.row.classList.toggle('off', !b.input.checked);
    }
    for (const el of descTexts) el.classList.toggle('off', !(chosen.details.has('description') && !leftOutNeed(draft, 'description', chosen.fields)));
    count.textContent = lines.length ? tn('cy.linesChosen', chosen.lines.size, { total: lines.length }) : '';
  }

  const fieldRows = fields.map((id) => box(chosen.fields, id, [h('span', { class: 'cy-label' }, t(FIELD_LABELS[id])), h('span', { class: `cy-value${id === 'headerNote' ? ' cy-note' : ''}` }, textOf(id))],
    { need: () => needOf(id), testId: `carry-field-${id}` }));

  const details = carriedDetails(draft);
  const detailRows = details.map((d) => box(chosen.details, d, h('span', { class: 'cy-label' }, t(DETAIL_LABELS[d])),
    { need: () => leftOutNeed(draft, d, chosen.fields), testId: `carry-detail-${d}` }));

  const descTexts = [];
  const lineRows = lines.map((i) => {
    const l = draft.lines[i];
    const was = before?.lines?.[i];
    const amount = l.quantity != null && l.unitPrice != null
      ? `${displayNumber(l.quantity, lang)}${l.unit?.code ? ` ${l.unit.label || l.unit.code}` : ''} × ${displayMoney(l.unitPrice, lang)} = ${displayMoney(lineTotal(l.quantity, l.unitPrice), lang)}`
      : '';
    const name = l.item?.label || l.subcategory?.label || l.category?.label || '';
    const texts = [l.reference ? changed(was?.reference, l.reference) : null, l.budgetYear ? changed(was?.budgetYear, l.budgetYear) : null].filter(Boolean);
    // Its old text shown, so that the user can tell whether to keep it.
    let desc = null;
    if (l.description) {
      desc = h('span', { class: 'cy-desc', 'data-testid': `carry-description-${i}` }, h('span', { class: 'cy-desc-label' }, t('f.lineDescription')), ' ', h('span', { class: 'cy-desc-text' }, changed(was?.description, l.description)));
      descTexts.push(desc);
    }
    return box(chosen.lines, i, [
      h('span', { class: 'cy-label' }, t('np.line', { n: i + 1 }), name ? ` · ${name}` : ''),
      h('span', { class: 'cy-value' }, [amount || null, ...texts].filter(Boolean).flatMap((x, j) => (j ? [' · ', x] : [x]))),
      desc,
    ], { testId: `carry-line-${i}` });
  });

  const selectAll = (on) => {
    for (const b of boxes) if (!(b.set === chosen.fields && locked.has(b.id))) { if (on) b.set.add(b.id); else b.set.delete(b.id); }
    paint();
  };

  const content = h('div', { class: 'cy' },
    h('p', { class: 'cy-intro' }, t(before ? 'cy.introRenew' : 'cy.intro', { source: draft.copiedFrom?.label || '' })),
    details.includes('description') ? h('p', { class: 'cy-intro', 'data-testid': 'carry-desc-note' }, t(before ? 'cy.descOffRenew' : 'cy.descOff')) : null,
    h('div', { class: 'cy-tools' },
      h('button', { type: 'button', class: 'link-btn', 'data-testid': 'carry-all', onclick: () => selectAll(true) }, t('cy.all')),
      h('button', { type: 'button', class: 'link-btn', 'data-testid': 'carry-none', onclick: () => selectAll(false) }, t('cy.none'))),
    fields.length ? h('fieldset', { class: 'cy-fields' }, h('legend', null, t('cy.header')), ...fieldRows) : null,
    lines.length ? h('fieldset', { class: 'cy-lines' }, h('legend', null, t('cy.lines'), count),
      detailRows.length ? h('div', { class: 'cy-details', role: 'group', 'aria-label': t('cy.eachLine') }, h('span', { class: 'cy-each' }, t('cy.eachLine')), ...detailRows) : null,
      h('div', { class: 'cy-list', 'data-testid': 'carry-lines' }, ...lineRows)) : null);
  paint();

  return new Promise((resolve) => {
    let result = null;
    const go = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'carry-create', onclick: () => { result = applyCarry(draft, chosen); m.close(); } },
      icon('arrowRight', { size: 16 }), t('cy.go'));
    const m = openModal({
      title: t(before ? 'cy.titleRenew' : 'cy.title'), content, testId: 'carry-dialog',
      footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'carry-cancel', onclick: () => m.close() }, t('g.cancel')), go],
      onClose: () => resolve(result),
    });
  });
}

// Asks, then makes what was chosen the draft being edited. Resolves to whether it did.
export async function startCarried(ctx, draft, options) {
  const picked = await chooseCarry(ctx, draft, options);
  if (!picked) return false;
  await ctx.startNewDraft(picked);
  return true;
}
