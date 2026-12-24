// Which budget lines a PO is on (1.93, lib/budget-book.js): the dialog that links one PO (split over several lines if
// asked, each part with its fiscal year) or several at once, and the block of the PO's page that says it. A link made here
// stays in PO Boost and wins over the PO's external reference; nothing is written to Talentia.
import { h, icon, clear } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { createCombobox } from './combobox.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { parseUserNumber, displayNumber } from '../lib/format.js';
import { BOOK_LIMITS, idKey, baseOf } from '../lib/budget-book.js';
import { orderKey } from '../lib/po-key.js';
import { budgetFormats, budgetYears, editBudgetLine, lineWords, percentText } from './budget-line.js';

const poLabel = (it) => t('bb.po', { n: it.number });
export const lineValue = (line) => ({ code: line.id, label: line.name || t('bb.noName') });

// A field to pick a budget line in, by its ID, name or cost centre.
export function budgetLinePicker(ctx, { value = null, onChange, testId, disabled = false } = {}) {
  return createCombobox({
    label: t('bb.line'), placeholder: t('bb.pick'), testId, disabled, value: value ? lineValue(value) : null, leadingIcon: 'search',
    loadAll: async () => ({ items: ctx.budgets.book.lines.map((l) => ({ ...lineValue(l), hint: l.costCenter || '' })) }),
    searchText: (it) => it.hint,
    onChange: (v) => onChange?.(v ? ctx.budgets.lineOf(v.code) : null),
  });
}

// `items`: [{ key, number, company, description, fact }]; `onDone()` once saved.
export function openBudgetLink(ctx, items, { onDone = null, facts = null } = {}) {
  const lang = getLanguage();
  const { money, fyName } = budgetFormats(ctx);
  const one = items.length === 1 ? items[0] : null;
  const total = items.reduce((n, it) => n + (Number(it.fact?.amount) || 0), 0);
  const byHand = items.filter((it) => ctx.budgets.links.pos[it.key]).length;
  const start = one ? ctx.budgets.partsOf(one.fact) : [];
  const allocation = one ? ctx.budgets.factAllocation(one.fact) : null;
  const shown = (share) => displayNumber(share * 100, lang, 2);
  let rows = (start.length ? start : [{ id: '', share: 1, fy: null }]).map((p) => ({ id: p.id, text: shown(p.share), share: p.share, fy: p.fy, exact: true }));
  const list = h('div', { class: 'bb-parts', 'data-testid': 'bb-parts' });
  const sum = h('p', { class: 'bb-parts-sum', role: 'status', 'data-testid': 'bb-parts-sum' });
  const problem = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'bb-link-problem', hidden: true });
  const years = budgetYears(ctx, rows.map((r) => r.fy).filter(Boolean));

  const used = () => rows.reduce((n, r) => n + (Number.isFinite(r.share) ? r.share : 0), 0);
  const drawSum = () => {
    const n = rows.filter((r) => r.id).reduce((x, r) => x + (Number.isFinite(r.share) ? r.share : 0), 0);
    const rest = 1 - n;
    sum.textContent = !rows.some((r) => r.id) ? t(byHand ? 'bb.link.willClear' : 'bb.link.empty') : rest > 0.0005 ? t('bb.link.rest', { pct: percentText(n), rest: percentText(rest), amount: money(total * rest) })
      : rest < -0.0005 ? t('bb.link.over', { pct: percentText(n) }) : t('bb.link.whole');
    sum.classList.toggle('bad', rest < -0.0005);
  };
  const draw = (focusRow = null) => {
    clear(list);
    rows.forEach((r, i) => {
      const line = r.id ? ctx.budgets.lineOf(r.id) : null;
      const amount = h('span', { class: 'bb-part-amount muted' });
      const said = () => { amount.textContent = Number.isFinite(r.share) ? money(total * r.share) : ''; };
      const picker = budgetLinePicker(ctx, { value: line, testId: `bb-part-${i}`, onChange: (l) => { r.id = l?.id || ''; drawSum(); } });
      said();
      list.append(h('div', { class: 'bb-part', 'data-testid': 'bb-part' },
        h('div', { class: 'field bb-part-line' }, h('label', null, t('bb.line')), picker.el, r.id && !line ? h('div', { class: 'field-error' }, t('bb.unknownId', { id: r.id })) : null),
        h('div', { class: 'field' }, h('label', { for: `bb-share-${i}` }, t('bb.link.share')), h('div', { class: 'bb-share' }, h('input', {
          class: 'input', id: `bb-share-${i}`, inputmode: 'decimal', value: r.text, 'data-testid': `bb-share-${i}`,
          oninput: (e) => { r.text = e.target.value; r.exact = false; r.share = parseUserNumber(r.text, lang) / 100; said(); drawSum(); },
        }), h('span', { 'aria-hidden': 'true' }, '%'), amount)),
        h('div', { class: 'field' }, h('label', { for: `bb-fy-${i}` }, t('bb.year')), h('select', {
          class: 'input', id: `bb-fy-${i}`, 'data-testid': `bb-fy-${i}`, onchange: (e) => { r.fy = e.target.value ? Number(e.target.value) : null; },
        }, h('option', { value: '', selected: r.fy == null }, t('bb.link.autoYear')), ...years.map((y) => h('option', { value: String(y), selected: r.fy === y }, fyName(y))))),
        rows.length > 1 ? h('button', {
          type: 'button', class: 'btn ghost sm bb-part-x', 'aria-label': t('bb.link.removePart'), 'data-tip': t('bb.link.removePart'), 'data-testid': `bb-part-x-${i}`, onclick: () => { rows.splice(i, 1); draw(); },
        }, icon('trash', { size: 15 })) : h('span')));
      if (focusRow === i) picker.focus();
    });
    drawSum();
    addBtn.disabled = rows.length >= BOOK_LIMITS.parts;
  };
  const addBtn = h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'bb-part-add',
    onclick: () => {
      // A PO all on one line is being split: halves to start from.
      if (rows.length === 1 && rows[0].share >= 0.9995 && rows[0].id) Object.assign(rows[0], { share: 0.5, text: shown(0.5), exact: true });
      const rest = Math.max(0, 1 - used());
      rows.push({ id: '', share: rest, text: shown(rest), fy: null, exact: true });
      draw(rows.length - 1);
    },
  }, icon('plus', { size: 14 }), t('bb.link.addPart'));
  const newBtn = h('button', {
    type: 'button', class: 'btn ghost sm', 'data-testid': 'bb-link-new',
    onclick: () => editBudgetLine(ctx, null, {
      id: allocation?.unknown?.[0] || '', facts,
      onSaved: async (line) => {
        if (!line) return;
        await ctx.budgets.refresh();
        const free = rows.find((r) => !r.id || idKey(r.id) === idKey(line.id));
        if (free) free.id = line.id;
        else rows.push({ id: line.id, share: Math.max(0, 1 - used()), text: shown(Math.max(0, 1 - used())), fy: null, exact: true });
        draw();
      },
    }),
  }, icon('plus', { size: 14 }), t('bb.newLine'));

  const save = async (automatic) => {
    problem.hidden = true;
    const say = (key, vars) => {
      problem.hidden = false;
      problem.textContent = t(key, vars);
    };
    let parts = null;
    if (!automatic) {
      const filled = rows.filter((r) => r.id);
      if (filled.some((r) => !(r.share > 0))) return say('bb.link.badShare');
      if (used() - rows.filter((r) => !r.id).reduce((n, r) => n + (Number.isFinite(r.share) ? r.share : 0), 0) > 1.0005) return say('bb.link.over', { pct: percentText(filled.reduce((n, r) => n + r.share, 0)) });
      parts = filled.length ? filled.map((r) => ({ id: r.id, share: r.share, fy: r.fy })) : null;
      if (!parts && !byHand) return say('bb.link.needLine');
    }
    let before;
    try {
      before = await ctx.budgets.link(new Map(items.map((it) => [it.key, parts])));
    } catch (err) {
      if (err?.code === 'full') return say('bb.link.full', { n: displayNumber(BOOK_LIMITS.links, lang) });
      problem.hidden = false;
      problem.textContent = errorText(err);
      return undefined;
    }
    m.close();
    const names = [...new Set((parts || []).map((p) => p.id))].join(', ');
    toast(parts ? tn('bb.link.done', items.length, { ids: names, po: one ? poLabel(one) : '' }) : tn('bb.link.cleared', items.length, { po: one ? poLabel(one) : '' }), 'ok', 8000, {
      action: { label: t('bk.undo'), testId: 'bb-undo', run: async () => { await ctx.budgets.link(before); onDone?.(); } },
    });
    onDone?.();
    return undefined;
  };
  // What applies without a link made by hand.
  const automatic = one && allocation && !byHand && allocation.how !== 'none' ? t(allocation.how === 'ref' ? 'bb.link.isRef' : 'bb.link.isRule')
    : one && allocation?.references?.length && !allocation.ids.length ? t('bb.link.refUnknown', { ref: allocation.references.slice(0, 3).join(', ') }) : '';
  const m = openModal({
    title: one ? t('bb.link.titleOne', { po: poLabel(one) }) : tn('bb.link.title', items.length), testId: 'bb-link', size: 'lg',
    content: h('div', { class: 'stack bb-dialog' },
      h('p', { class: 'help bb-link-what' }, one ? [one.description, money(total)].filter(Boolean).join(' · ') : t('bb.link.many', { amount: money(total) })),
      automatic ? h('p', { class: 'help', 'data-testid': 'bb-link-auto' }, icon('info', { size: 14 }), ' ', automatic) : null,
      !one && byHand ? h('p', { class: 'help', 'data-testid': 'bb-link-replaces' }, icon('info', { size: 14 }), ' ', tn('bb.link.replaces', byHand)) : null,
      list, h('div', { class: 'bb-link-more' }, addBtn, newBtn), sum, problem, h('p', { class: 'help' }, t('bb.link.local'))),
    footer: [
      byHand ? h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'bb-link-clear', onclick: busyClick(() => save(true)) }, t('bb.link.clear')) : null,
      h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, t('g.cancel')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'bb-link-save', onclick: busyClick(() => save(false)) }, icon('save', { size: 16 }), t('bd.save')),
    ].filter(Boolean),
  });
  draw(rows[0].id ? null : 0);
  return m;
}

// What the dialog takes, of a PO of the lists.
export const linkItemOf = (ctx, o) => ({ key: orderKey(o), number: o.number, company: o.company, description: o.description || '', fact: ctx.budgets.factOf(o).fact });

// The block of a PO's page: { el, refresh(order) }, hidden while budget lines are not used.
export function budgetLineBlock(ctx, order) {
  const el = h('section', { class: 'card bb-block', 'data-testid': 'po-budget-own', hidden: true, 'aria-label': t('bb.block') });
  let shown = order;
  // What is left on a line needs every PO: said once the ledger is read.
  let ledger = null;
  const refresh = (o = shown) => {
    shown = o;
    el.hidden = !(ctx.budgets.active && o?.number && o?.company);
    if (el.hidden) return clear(el);
    ctx.budgets.ledger().then((v) => {
      if (v === ledger) return;
      ledger = v;
      if (el.isConnected) refresh();
    }).catch(() => {});
    const { money, fyName } = budgetFormats(ctx);
    const { fact, allocation } = ctx.budgets.factOf(o);
    const linked = allocation.entries.filter((e) => e.line);
    const rest = allocation.entries.filter((e) => !e.line);
    const row = (e) => {
      const { base, kind } = baseOf(e.line, e.fy);
      const use = ledger ? ctx.budgets.view(ledger, { fy: e.fy }).lines.find((u) => u.line === e.line) : null;
      const left = base == null ? t('bb.noAmount') : use ? t(use.left < 0 ? 'bb.block.over' : 'bb.block.left', { amount: money(Math.abs(use.left)), base: money(base), kind: t(`bb.${kind}`).toLowerCase() }) : '';
      return h('li', { 'data-testid': 'po-budget-entry', 'data-id': e.line.id },
        h('div', { class: 'bb-entry-head' }, h('b', { class: 'mono' }, e.line.id), e.line.name ? h('span', null, e.line.name) : null, h('span', { class: 'chip bl-tag' }, fyName(e.fy)),
          h('span', { class: 'chip bl-tag', 'data-tip': t(`bb.how.${e.how}Tip`) }, t(`bb.how.${e.how}`))),
        h('div', { class: 'sub' }, [t('bb.block.figures', { ordered: money(e.ordered + e.approval), received: money(e.received) }), left].filter(Boolean).join(' · ')));
    };
    const unknown = allocation.unknown || [];
    clear(el).append(...[
      h('div', { class: 'bb-block-head' }, h('h3', null, icon('target', { size: 16 }), ' ', t('bb.block')),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-budget-link', onclick: () => openBudgetLink(ctx, [{ key: orderKey(o), number: o.number, company: o.company, description: o.description || '', fact }]) },
          icon(linked.length ? 'edit' : 'plus', { size: 14 }), t(linked.length ? 'bb.block.change' : 'bb.block.link'))),
      linked.length ? h('ul', { class: 'bb-entries' }, ...linked.map(row)) : h('p', { class: 'muted', 'data-testid': 'po-budget-none' }, t('bb.block.none')),
      linked.length && rest.length ? h('p', { class: 'help', 'data-testid': 'po-budget-rest' }, t('bb.block.rest', { amount: money(rest.reduce((n, e) => n + e.ordered + e.approval, 0)) })) : null,
      unknown.length ? h('p', { class: 'help', 'data-testid': 'po-budget-unknown' }, icon('alert', { size: 14 }), ' ', tn('bb.block.unknown', unknown.length, { ids: unknown.slice(0, 4).join(', ') }), ' ',
        h('button', { type: 'button', class: 'link-btn', 'data-testid': 'po-budget-create', onclick: () => editBudgetLine(ctx, null, { id: unknown[0] }) }, t('bb.block.create', { id: unknown[0] }))) : null].filter(Boolean));
    return el;
  };
  refresh();
  return { el, refresh };
}

export { lineWords };
