// The organization's article guide on screen (1.88, lib/article-guide.js): the budget heading and category beside an
// article where one is picked, and the whole guide to read, by heading, searchable. Read only; text only (never HTML).
import { h, icon, clear, debounce } from './dom.js';
import { highlight } from './combobox.js';
import { openModal } from './components.js';
import { t, tn } from '../lib/i18n.js';
import { guideGroups } from '../lib/article-guide.js';

// A category's code, small, beside a heading.
const tagOf = (category) => (category ? h('span', { class: 'ag-tag', 'data-testid': 'ag-tag' }, category) : null);

// What an article's option shows under its label (ui/combobox.js decorate): its heading (`query` marked) and category,
// its description when the option is the active one (and as its tooltip).
export function guideOption(entry, query = '') {
  if (!entry) return null;
  const el = h('span', { class: 'ag-opt', 'data-testid': 'ag-opt' },
    h('span', { class: 'ag-line' }, h('span', { class: 'ag-heading' }, ...highlight(entry.heading, query)), tagOf(entry.category)),
    entry.description ? h('span', { class: 'ag-desc' }, ...highlight(entry.description, query)) : null);
  return { el, title: entry.description ? `${entry.heading}: ${entry.description}` : entry.heading };
}

// What a chosen article's line says (views/new-po.js): its heading and category; its description to open.
export function guideNote(entry, { testId = 'ag-note' } = {}) {
  if (!entry) return null;
  const line = h('span', { class: 'ag-line' }, icon('wallet', { size: 14 }), h('span', { class: 'sr-only' }, `${t('ag.heading')}: `),
    h('span', { class: 'ag-heading' }, entry.heading), tagOf(entry.category));
  if (!entry.description) return h('div', { class: 'ag-note', 'data-testid': testId }, line);
  return h('details', { class: 'ag-note', 'data-testid': testId },
    h('summary', { title: t('ag.more') }, line, h('span', { class: 'ag-more' }, t('ag.more'))),
    h('p', { class: 'ag-desc-full' }, entry.description));
}

// The button opening the whole guide.
export function guideButton(onOpen, { testId = 'ag-open', cls = 'btn sm' } = {}) {
  return h('button', { type: 'button', class: cls, 'data-testid': testId, title: t('ag.openTitle'), onclick: onOpen }, icon('book', { size: 14 }), t('ag.open'));
}

// The whole guide, read only: its title and source, searchable (an article's code or Talentia label, a heading, a
// category, a description), by heading. `labels`: the articles' Talentia labels known (lib/article-guide.js guideLabels).
export function openArticleGuide(guide, { labels = new Map(), query = '' } = {}) {
  const search = h('input', {
    type: 'search', class: 'input', autofocus: true, value: query, placeholder: t('ag.search.ph'), 'aria-label': t('ag.search'),
    'data-testid': 'ag-search', autocomplete: 'off', spellcheck: 'false',
  });
  const status = h('p', { class: 'muted ag-status', role: 'status', 'aria-live': 'polite', 'data-testid': 'ag-status' });
  const list = h('div', { class: 'ag-groups', 'data-testid': 'ag-groups' });
  const total = guide.articles.length;
  function render() {
    const q = search.value.trim();
    const groups = guideGroups(guide, q, labels);
    const n = groups.reduce((sum, g) => sum + g.rows.length, 0);
    status.textContent = q ? t('ag.found', { n, total }) : tn('ag.count', total);
    clear(list);
    if (!n) { list.append(h('p', { class: 'muted ag-empty' }, t('ag.none'))); return; }
    for (const g of groups) {
      list.append(h('section', { class: 'ag-group', 'data-testid': 'ag-group' },
        h('h3', null, h('span', null, ...highlight(g.heading, q)), h('span', { class: 'ag-n' }, tn('ag.count', g.rows.length))),
        h('ul', { class: 'ag-rows' }, ...g.rows.map((r) => h('li', { class: 'ag-row', 'data-testid': 'ag-row', 'data-article': r.article },
          h('span', { class: 'ag-code mono' }, ...highlight(r.article, q)),
          h('span', { class: 'ag-text' },
            r.label ? h('span', { class: 'ag-label' }, ...highlight(r.label, q)) : null,
            r.description ? h('span', { class: 'ag-desc-full' }, ...highlight(r.description, q)) : null),
          r.category ? h('span', { class: 'ag-tag' }, ...highlight(r.category, q)) : h('span'))))));
    }
  }
  search.addEventListener('input', debounce(render, 120));
  render();
  const meta = [guide.source ? t('ag.source', { source: guide.source }) : null, guide.companies?.length ? t('ag.companies', { list: guide.companies.join(', ') }) : null].filter(Boolean);
  const content = h('div', { class: 'ag-view' },
    meta.length ? h('p', { class: 'muted ag-meta', 'data-testid': 'ag-meta' }, meta.join(' · ')) : null,
    h('p', { class: 'ag-intro' }, t('ag.intro')),
    h('div', { class: 'ag-search' }, icon('search', { size: 16 }), search),
    status, list);
  return openModal({ title: guide.title || t('ag.title'), size: 'lg', content, testId: 'ag-modal' });
}
