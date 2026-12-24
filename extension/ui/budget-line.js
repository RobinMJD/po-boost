// A budget line, new or changed (1.93, lib/budget-book.js): only its ID is asked for; its name, cost centre and amounts per
// fiscal year (budget, forecast) are optional, and so is a rule ("also count the POs of…": those no link and no reference
// puts on a line). Shared by the Budgets page and by the link dialog (ui/budget-link.js), with how both write amounts,
// shares and fiscal years. Nothing here writes to Talentia.
import { h, icon } from './dom.js';
import { openModal, confirmDialog, toast, busyClick } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { BUDGET_DIMS } from '../lib/budgets.js';
import { BOOK_KEYS, BOOK_LIMITS, withBookLine, withoutBookLines, relinked, linksOf, bookOf, idKey, yearsInBook } from '../lib/budget-book.js';
import { financeOf, groupBy } from '../lib/insights.js';
import { parseUserNumber, displayNumber, numberFormat, localeOf } from '../lib/format.js';

// { money(n), exact(n), big(n), pct(share), fyName(year) } in the user's language and settings.
export function budgetFormats(ctx) {
  const locale = localeOf(getLanguage());
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const percent = numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const prefs = financeOf(ctx.settings);
  const money = (n) => whole.format(Math.round(Number(n) || 0) || 0);
  return {
    money, big: (n) => (prefs.thousands ? compact.format(n) : money(n)), pct: (share) => percent.format(share),
    fyName: (first) => (prefs.fyStart === 1 ? String(first) : `${first}/${String(Number(first) + 1).slice(2)}`),
  };
}

// Beside budget figures on a page that picks companies: they count every company all the same. Null while none is picked.
export function everyCompanyNote(ctx) {
  if (!ctx.budgets.active || !ctx.financePicks?.().length) return null;
  return h('p', { class: 'help', 'data-testid': 'bb-every-company' }, t('bb.everyCompany'));
}

// A share with its decimals, for the ones typed: "33.33%".
export const percentText = (share) => `${displayNumber(share * 100, getLanguage(), 2)}${getLanguage() === 'fr' ? '\u00a0' : ''}%`;

// A line in words: "BL-10001 · Software", its ID alone without a name.
export const lineWords = (line) => (line?.name ? t('bb.idName', { id: line.id, name: line.name }) : line?.id || '');

// A line to watch (lib/budget-book.js bookAlerts), in a few words: "Software (92 % received)", or what is ordered beyond it.
export function watchWords(ctx, u) {
  const { pct } = budgetFormats(ctx);
  const byReceived = u.level === 'over' || u.level === 'alert';
  return t(byReceived ? 'bb.watch.received' : 'bb.watch.ordered', { name: u.line.name || u.line.id, pct: u.base > 0 ? pct(byReceived ? u.share : u.orderedShare) : '—' });
}

// What a line's rule counts, in words; '' without one.
export function ruleWords(line, nameOf = (dim, v) => v) {
  if (!line.rule) return '';
  if (line.rule.dim === 'all') return t('bb.rule.allPos');
  const names = line.rule.values.map((v) => nameOf(line.rule.dim, v));
  return t('bd.scopeOf', { dim: t(`ana.g.${line.rule.dim}`), list: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}` });
}

// `line`: the one to change, null for a new one, whose ID may be given (`id`); `facts`: the POs known, for the rule's values
// (() → facts, or none: no rule offered). `onSaved(line)`.
export function editBudgetLine(ctx, line = null, { id = '', facts = null, onSaved = null } = {}) {
  const lang = getLanguage();
  const { big, fyName } = budgetFormats(ctx);
  const input = (name, value, limit, extra = {}) => h('input', { class: 'input', id: `bb-${name}`, 'data-testid': `bb-${name}`, maxlength: String(limit), value, ...extra });
  const idInput = input('id', line?.id || id, BOOK_LIMITS.id, { autofocus: true, required: true });
  const nameInput = input('name', line?.name || '', BOOK_LIMITS.name);
  const ccInput = input('cc', line?.costCenter || '', BOOK_LIMITS.costCenter);
  const pending = h('input', { type: 'checkbox', 'data-testid': 'bb-pending', checked: line ? line.pending : true });
  const problem = h('p', { class: 'field-error', 'data-testid': 'bb-problem', role: 'alert', hidden: true });
  const shown = (v) => (v == null ? '' : displayNumber(v, lang, 2));

  // Amounts: one row per fiscal year, this year's always there.
  const years = new Map(Object.entries(line?.years || {}).map(([y, a]) => [Number(y), { budget: shown(a.budget), forecast: shown(a.forecast) }]));
  const thisYear = ctx.budgets.year();
  if (!years.has(thisYear)) years.set(thisYear, { budget: '', forecast: '' });
  const yearRows = h('tbody');
  const drawYears = (focus = null) => {
    yearRows.replaceChildren(...[...years.keys()].sort((a, b) => b - a).map((y) => h('tr', { 'data-year': String(y) }, h('th', { scope: 'row' }, fyName(y)),
      ...['budget', 'forecast'].map((kind) => h('td', null, h('input', {
        class: 'input money-input', inputmode: 'decimal', value: years.get(y)[kind], 'data-testid': `bb-${kind}-${y}`, 'aria-label': t(`bb.edit.${kind}Of`, { year: fyName(y) }),
        oninput: (e) => { years.get(y)[kind] = e.target.value; },
      }))))));
    if (focus) yearRows.querySelector(`[data-testid="bb-budget-${focus}"]`)?.focus();
  };
  const addYear = (by) => h('button', {
    type: 'button', class: 'btn ghost sm', 'data-testid': by > 0 ? 'bb-year-next' : 'bb-year-before',
    onclick: () => {
      if (years.size >= BOOK_LIMITS.years) return;
      const y = by > 0 ? Math.max(...years.keys()) + 1 : Math.min(...years.keys()) - 1;
      years.set(y, { budget: '', forecast: '' });
      drawYears(y);
    },
  }, icon('plus', { size: 14 }), t(by > 0 ? 'bb.edit.nextYear' : 'bb.edit.yearBefore'));
  drawYears();

  // The rule.
  let dim = line?.rule?.dim || '';
  const chosen = new Set(line?.rule?.values || []);
  const valuesBox = h('div', { class: 'bd-values', 'data-testid': 'bb-values' });
  const all = facts ? facts() : [];
  const drawValues = () => {
    if (!dim) return valuesBox.replaceChildren();
    if (dim === 'all') return valuesBox.replaceChildren(h('p', { class: 'help' }, t('bb.rule.allHelp')));
    const groups = groupBy(all, dim).filter((g) => g.key).slice(0, 300);
    for (const v of chosen) if (!groups.some((g) => g.key === v)) groups.unshift({ key: v, label: v, total: 0 });
    if (!groups.length) return valuesBox.replaceChildren(h('p', { class: 'help' }, t('bd.noValues')));
    return valuesBox.replaceChildren(...groups.map((g) => h('label', { class: 'bd-value' },
      h('input', { type: 'checkbox', value: g.key, checked: chosen.has(g.key), 'data-testid': 'bb-value', onchange: (e) => (e.target.checked ? chosen.add(g.key) : chosen.delete(g.key)) }),
      h('span', null, dim === 'supplier' ? g.label || g.key : g.key), g.total ? h('span', { class: 'sub' }, big(g.total)) : null)));
  };
  const dimSelect = h('select', { class: 'input', id: 'bb-dim', 'data-testid': 'bb-dim', onchange: (e) => { dim = e.target.value; chosen.clear(); drawValues(); } },
    h('option', { value: '' }, t('bb.rule.none')), ...BUDGET_DIMS.map((d) => h('option', { value: d }, d === 'all' ? t('bb.rule.allPos') : t(`ana.g.${d}`))));
  dimSelect.value = dim;
  drawValues();

  const read = () => {
    const amounts = {};
    for (const [y, a] of years) {
      const of = (text) => (String(text).trim() === '' ? null : parseUserNumber(text, lang));
      const [budget, forecast] = [of(a.budget), of(a.forecast)];
      if ([budget, forecast].some((n) => n != null && !Number.isFinite(n))) return { why: 'amount', year: y };
      if (budget != null || forecast != null) amounts[y] = { budget, forecast };
    }
    if (!idInput.value.trim()) return { why: 'noId' };
    if (dim && dim !== 'all' && !chosen.size) return { why: 'values' };
    if (chosen.size > BOOK_LIMITS.values) return { why: 'manyValues' };
    return { line: { id: idInput.value, name: nameInput.value, costCenter: ccInput.value, years: amounts, rule: dim ? { dim, values: [...chosen] } : null, pending: pending.checked } };
  };
  const say = (why, vars) => {
    problem.hidden = false;
    problem.textContent = t(`bb.problem.${why}`, vars);
  };
  const saveBtn = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'bb-save',
    onclick: busyClick(async () => {
      problem.hidden = true;
      const got = read();
      if (got.why) return say(got.why, { year: got.year ? fyName(got.year) : '', n: BOOK_LIMITS.values });
      try {
        const was = line?.id ?? null;
        await store.updateMany([BOOK_KEYS.book, BOOK_KEYS.links], (now) => {
          const book = withBookLine(now[BOOK_KEYS.book], got.line, { was });
          const id = book.lines.find((l) => idKey(l.id) === idKey(got.line.id)).id;
          return { [BOOK_KEYS.book]: book, ...(was != null && was !== id ? { [BOOK_KEYS.links]: relinked(now[BOOK_KEYS.links], was, id) } : {}) };
        });
      } catch (err) {
        if (['exists', 'full', 'noId'].includes(err?.code)) return say(err.code, { id: ctx.budgets.lineOf(idInput.value)?.id || idInput.value.trim(), n: BOOK_LIMITS.lines });
        problem.hidden = false;
        problem.textContent = errorText(err);
        return undefined;
      }
      m.close();
      const saved = bookOf(await store.get(BOOK_KEYS.book, null)).lines.find((l) => idKey(l.id) === idKey(got.line.id));
      toast(t(line ? 'bb.saved' : 'bb.added', { id: saved?.id || got.line.id }));
      onSaved?.(saved);
      return undefined;
    }),
  }, icon('save', { size: 16 }), t('bd.save'));
  const field = (name, label, control, help) => h('div', { class: 'field' }, h('label', { for: `bb-${name}` }, label), control, help ? h('div', { class: 'help' }, help) : null);
  const m = openModal({
    title: line ? t('bb.edit.title', { id: line.id }) : t('bb.edit.new'), testId: 'bb-editor',
    content: h('div', { class: 'stack bd-form' },
      h('div', { class: 'bd-row' }, field('id', t('bb.id'), idInput, t('bb.edit.idHelp')), field('cc', t('bb.costCenter'), ccInput, t('bb.optional'))),
      field('name', t('bb.name'), nameInput, t('bb.optional')),
      h('div', { class: 'field' }, h('table', { class: 'table compact bb-years', 'data-testid': 'bb-years' },
        h('thead', null, h('tr', null, h('th', null, t('bb.year')), h('th', null, t('bb.budget')), h('th', null, t('bb.forecast')))), yearRows),
      h('div', { class: 'bb-year-more' }, addYear(1), addYear(-1)), h('div', { class: 'help' }, t('bb.edit.amountsHelp'))),
      facts || line?.rule ? h('details', { class: 'bb-rule', open: !!line?.rule }, h('summary', { 'data-testid': 'bb-rule' }, t('bb.rule.title')),
        h('p', { class: 'help' }, t('bb.rule.help')), field('dim', t('bb.rule.of'), dimSelect), valuesBox) : null,
      h('label', { class: 'pref-check' }, pending, h('span', null, h('b', null, t('bb.pending')), h('span', { class: 'help' }, t('bb.pendingHelp')))),
      problem),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'bb-cancel', onclick: () => m.close() }, t('g.cancel')), saveBtn],
  });
  return m;
}

// Removes lines (asked first), with the links made by hand to them; one click brings all of it back.
export async function deleteBudgetLines(ctx, ids) {
  const keys = new Set(ids.map(idKey));
  const linked = Object.values(ctx.budgets.links.pos).filter((l) => l.parts.some((p) => keys.has(idKey(p.id)))).length;
  if (!(await confirmDialog({
    title: tn('bb.delete.title', ids.length, { id: ids[0] }), text: [t('bb.delete.text'), linked ? ` ${tn('bb.delete.links', linked)}` : ''].join(''), confirmLabel: t('bd.delete'), danger: true,
  }))) return false;
  let before = null;
  await store.updateMany([BOOK_KEYS.book, BOOK_KEYS.links], (now) => {
    before = { book: bookOf(now[BOOK_KEYS.book]).lines.filter((l) => keys.has(idKey(l.id))), links: linksOf(now[BOOK_KEYS.links]).pos };
    return { [BOOK_KEYS.book]: withoutBookLines(now[BOOK_KEYS.book], ids), [BOOK_KEYS.links]: ids.reduce((v, id) => relinked(v, id, null), now[BOOK_KEYS.links]) };
  });
  toast(tn('bb.delete.done', ids.length, { id: ids[0] }), 'ok', 8000, {
    action: {
      label: t('bk.undo'), testId: 'bb-undo',
      run: () => store.updateMany([BOOK_KEYS.book, BOOK_KEYS.links], (now) => {
        const book = bookOf(now[BOOK_KEYS.book]);
        const have = new Set(book.lines.map((l) => idKey(l.id)));
        const pos = { ...linksOf(now[BOOK_KEYS.links]).pos };
        for (const [key, l] of Object.entries(before.links)) if (l.parts.some((p) => keys.has(idKey(p.id)))) pos[key] = l;
        return { [BOOK_KEYS.book]: { ...book, lines: [...book.lines, ...before.book.filter((l) => !have.has(idKey(l.id)))] }, [BOOK_KEYS.links]: { v: 1, pos } };
      }),
    },
  });
  return true;
}

// The fiscal years to choose from: those with amounts, this one, its neighbours, and `more`; latest first.
export const budgetYears = (ctx, more = []) => {
  const now = ctx.budgets.year();
  return [...new Set([...yearsInBook(ctx.budgets.book).map(Number), now + 1, now, now - 1, ...more.map(Number)])].filter(Boolean).sort((a, b) => b - a);
};
