import { h, icon, clear } from '../ui/dom.js';
import { confirmDialog, promptDialog, busyClick } from '../ui/components.js';
import { exportTemplatesDialog, fileChooser, importFromFile } from '../ui/transfer.js';
import { t, getLanguage, relativeTime } from '../lib/i18n.js';
import { draftTotal, cloneAsNewDraft } from '../lib/model.js';
import { displayMoney, displayDateTime } from '../lib/format.js';
import { buildTemplatesFile, exportFileName } from '../lib/backup.js';
import * as store from '../lib/store.js';
import { hrefOf } from '../lib/features.js';

// Templates, shared as files: "Export" saves one ("<name>_<date>.json"), "Export all" every one, both after saying what
// the file holds (ui/transfer.js exportTemplatesDialog); "Import" adds those of any PO Boost file (lib/backup.js: without
// a company, codes only, never twice).
export function renderTemplates(ctx, root) {
  const lang = getLanguage();
  const grid = h('div', { class: 'tpl-grid', 'data-testid': 'templates' });
  const chooser = fileChooser({
    testId: 'templates-import-input',
    onFile: async (file) => {
      const res = await importFromFile(ctx, file, { scope: 'templates' });
      if (res) await render({ highlight: new Set(res.added.templates) });
    },
  });
  const exportAllBtn = h('button', {
    type: 'button', class: 'btn', title: t('tp.exportAllTip'), 'data-testid': 'templates-export-all', onclick: busyClick(async () => {
      const count = (await store.get(store.KEYS.templates, [])).length;
      if (!count) return;
      await exportTemplatesDialog({
        count,
        build: async (leaveOut) => ({
          name: exportFileName(t('xp.templatesName')), ...buildTemplatesFile(await store.get(store.KEYS.templates, []), { appVersion: ctx.version, leaveOut }),
        }),
      });
    }),
  }, icon('download', { size: 16 }), t('tp.exportAll'));
  // Templates are part of creating a PO (1.26): reached from, and back to, New purchase order.
  root.append(
    h('a', { class: 'btn ghost sm tp-back', href: hrefOf('new'), 'data-testid': 'templates-back' }, icon('arrowLeft', { size: 14 }), t('nav.new')),
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, t('tp.title')), h('p', null, t('tp.subtitle'))),
      h('div', { class: 'head-actions' },
        h('button', { type: 'button', class: 'btn', title: t('tp.importTip'), 'data-testid': 'templates-import', onclick: chooser.open }, icon('upload', { size: 16 }), t('tp.import')),
        exportAllBtn)),
    grid, chooser.input);

  function card(tp, highlight) {
    const d = tp.draft;
    const exportBtn = h('button', {
      type: 'button', class: 'btn sm ghost', 'aria-label': t('tp.export'), title: t('tp.exportTip'), 'data-testid': 'template-export',
      onclick: busyClick(() => exportTemplatesDialog({
        count: 1,
        // What is stored when "Export" is clicked (renamed in another tab, say), else what is shown.
        build: async (leaveOut) => {
          const now = (await store.get(store.KEYS.templates, [])).find((x) => x.id === tp.id) || tp;
          return { name: exportFileName(now.name), ...buildTemplatesFile([now], { appVersion: ctx.version, leaveOut }) };
        },
      })),
    }, icon('download', { size: 15 }));
    return h('div', { class: `card tpl-card${highlight ? ' just-imported' : ''}`, 'data-testid': 'template-card', 'data-template': tp.id },
      h('div', { class: 'tpl-head' },
        h('span', { class: 'tpl-icon', 'aria-hidden': 'true' }, icon('layers', { size: 16 })),
        h('h3', null, tp.name),
        tp.importedAt ? h('span', { class: 'tpl-tag', title: t('tp.importedTip', { when: displayDateTime(tp.importedAt, lang) }), 'data-testid': 'template-imported' },
          icon('download', { size: 11 }), t('tp.imported')) : null),
      h('div', { class: 'meta' }, [d.supplier?.label, d.department?.label].filter(Boolean).join(' · ') || '—'),
      h('div', { class: 'meta' }, [d.lines?.[0]?.item?.label, (d.lines?.length || 0) > 1 ? t('np.lines', { n: d.lines.length }) : ''].filter(Boolean).join(' · ')),
      h('div', { class: 'amount' }, displayMoney(draftTotal(d), lang)),
      h('div', { class: 'meta' }, relativeTime(tp.createdAt)),
      h('div', { class: 'row' },
        h('button', {
          type: 'button', class: 'btn primary sm', 'data-testid': 'template-use', onclick: busyClick(async () => {
            await ctx.startNewDraft(cloneAsNewDraft(d, { copiedFrom: { kind: 'template', label: tp.name } }));
            ctx.navigate('new');
          }),
        }, icon('plus', { size: 14 }), t('tp.use')),
        h('span', { class: 'grow' }),
        h('button', {
          type: 'button', class: 'btn sm ghost', 'aria-label': t('tp.rename'), title: t('tp.rename'), 'data-testid': 'template-rename', onclick: busyClick(async () => {
            const name = await promptDialog({ title: t('tp.rename'), label: t('tp.namePrompt'), value: tp.name });
            if (!name) return;
            await store.update(store.KEYS.templates, (all) => all.map((x) => (x.id === tp.id ? { ...x, name } : x)), []);
            await render();
          }),
        }, icon('edit', { size: 15 })),
        exportBtn,
        h('button', {
          type: 'button', class: 'btn sm ghost danger', 'aria-label': t('tp.delete'), title: t('tp.delete'), 'data-testid': 'template-delete', onclick: busyClick(async () => {
            if (!(await confirmDialog({ title: t('tp.delete'), text: t('tp.deleteConfirm', { name: tp.name }), confirmLabel: t('tp.delete'), danger: true }))) return;
            await store.update(store.KEYS.templates, (all) => all.filter((x) => x.id !== tp.id), []);
            await render();
          }),
        }, icon('trash', { size: 15 }))));
  }

  let renderSeq = 0;
  async function render({ highlight = new Set() } = {}) {
    const seq = ++renderSeq;
    const templates = await store.get(store.KEYS.templates, []);
    if (seq !== renderSeq) return;
    exportAllBtn.hidden = !templates.length;
    clear(grid);
    if (!templates.length) {
      grid.append(h('div', { class: 'card empty', style: { gridColumn: '1 / -1' } }, icon('layers', { size: 40 }), h('div', null, t('tp.empty'))));
      return;
    }
    for (const tp of templates) grid.append(card(tp, highlight.has(tp.id)));
    // The templates just imported come first; the first one is brought into view.
    const first = grid.querySelector('.just-imported');
    if (first) first.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  render();
}
