// Exporting Purchase orders (1.46): the list as shown, or the POs ticked, saved as Excel or CSV with the columns the
// list shows, or with columns of the user's choice: ticked in the order wanted in the file, the arrows moving them. The
// choice is kept per stage at once (settings.exportColumns, lib/stages.js; in backups with the interface), so the next
// export of the stage opens on it.
import { h, icon, keepFocus } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { t, tn } from '../lib/i18n.js';
import { STAGE_COLUMNS, columnsOf, exportColumnsOf, withExportColumns } from '../lib/stages.js';
import { COLUMNS, exportTable } from './po-columns.js';
import { saveTables } from './exports.js';

// `rows`: what to save, in the list's order; `name`: the file's name (its date is added); `selection`: the POs ticked
// (else the list as shown); `env`: the columns' (ui/po-columns.js).
export function exportOrdersDialog(ctx, { stage, rows, name, env, selection = false }) {
  if (!rows.length) {
    toast(t('ex.nothing'), 'info');
    return null;
  }
  const shown = columnsOf(ctx.settings, stage);
  const saved = exportColumnsOf(ctx.settings, stage);
  let use = saved.use;
  // Nothing chosen yet: the picker starts from the columns shown.
  let ids = saved.ids || [...shown];
  let picked = !!saved.ids;
  const label = (id) => t(COLUMNS[id].label);
  const names = (list) => list.map(label).join(', ');
  const columns = () => (use === 'chosen' ? ids : shown);

  // Kept at once, with the settings as stored now (another tab may have changed one).
  const save = () => ctx.saveSettings((s) => ({ exportColumns: withExportColumns(s, stage, { ids, use }).exportColumns ?? null }))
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

  const list = h('ol', { class: 'cols-list xc-list', 'data-testid': 'xc-list', 'aria-label': t('xc.chosen') });
  const count = h('span', { class: 'xc-count', 'data-testid': 'xc-count' });
  const picker = h('div', { class: 'xc-picker', 'data-testid': 'xc-picker' },
    h('p', { class: 'help' }, t('xc.help', { stage: t(`or.stage.${stage}`) })),
    h('div', { class: 'xc-tools' }, count,
      h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'xc-from-shown', onclick: () => change([...shown]) }, icon('eye', { size: 14 }), t('xc.fromShown')),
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
    const rest = STAGE_COLUMNS[stage].filter((id) => !ids.includes(id));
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
    const cols = columns();
    if (!cols.length) return;
    try {
      await saveTables({ name, format, settings: ctx.settings, tables: [exportTable(t(`or.stage.${stage}`), rows, cols, env)] });
      m.close();
    } catch (err) {
      toast(t('ex.failed', { error: err?.message || String(err) }), 'bad', 6000);
    }
  }

  draw();
  const m = openModal({
    title: selection ? t('xc.titleSelection') : t('xc.title', { stage: t(`or.stage.${stage}`) }), testId: 'orders-export-dialog',
    content: h('div', null,
      h('p', { class: 'help', style: { marginTop: 0 }, 'data-testid': 'xc-lead' }, selection ? tn('xc.leadSelection', rows.length) : tn('xc.lead', rows.length)),
      h('fieldset', { class: 'xc-use' }, h('legend', { class: 'sr-only' }, t('xc.columns')), h('div', { class: 'view-opts' }, options.shown.el, options.chosen.el)),
      picker),
    footer: [hint, h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'xc-cancel', onclick: () => m.close() }, t('g.cancel')), csvBtn, xlsxBtn],
  });
  return m;
}
