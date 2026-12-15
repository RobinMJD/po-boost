// The Guide (1.78): everything about purchase orders, step by step, in the user's language (lib/guide-en.js,
// lib/guide-fr.js), with diagrams (ui/guide-diagrams.js). A table of contents, a search through every section, each
// chapter with Previous / Next, deep links (#guide?c=<chapter>&s=<section>), "Do it now" buttons to PO Boost's screens
// (never a write), and a print view (one chapter, or all). What depends on the organization comes from its settings now
// (lib/guide.js guideFacts). Nothing is read from Talentia or anywhere else: it works signed out, offline and in the demo.
import { h, icon, clear } from '../ui/dom.js';
import { getLanguage } from '../lib/i18n.js';
import { hrefOf, pageOn } from '../lib/features.js';
import { contentOf, guideFacts, fill, searchGuide, DO_TARGETS, CHAPTER_IDS } from '../lib/guide.js';
import { diagram } from '../ui/guide-diagrams.js';
import { connectedServices } from '../lib/service-state.js';
import { serviceName } from '../lib/services.js';

// A text's **bold** and *italic* parts (Talentia's and VDoc's words), as text nodes: never as HTML.
export function richText(text) {
  const out = [];
  for (const [i, part] of String(text).split(/\*\*(.+?)\*\*/g).entries()) {
    if (i % 2) out.push(h('strong', null, part));
    else for (const [j, bit] of part.split(/\*(.+?)\*/g).entries()) if (bit) out.push(j % 2 ? h('em', null, bit) : bit);
  }
  return out;
}

export function renderGuide(ctx, root) {
  const lang = getLanguage();
  const G = contentOf(lang);
  const services = connectedServices(ctx.config?.org).map((s) => serviceName(s, lang));
  const facts = guideFacts(ctx.settings, { lang, services });
  const params = ctx.routeParams || new URLSearchParams();
  let chapterId = CHAPTER_IDS.includes(params.get('c')) ? params.get('c') : null;
  let query = '';
  let mode = 'chapter';
  const tx = (s) => fill(s, facts);
  const rich = (s) => richText(tx(s));

  const searchInput = h('input', {
    type: 'search', class: 'input guide-search', 'data-testid': 'guide-search', placeholder: G.UI.search, 'aria-label': G.UI.search,
    oninput: () => { query = searchInput.value; draw(); },
  });
  const printBtn = (all) => h('button', {
    type: 'button', class: 'btn sm', 'data-testid': all ? 'guide-print-all' : 'guide-print-chapter',
    onclick: () => print(all),
  }, icon('printer', { size: 14 }), all ? G.UI.printAll : G.UI.printChapter);
  const head = h('div', { class: 'page-head guide-head' },
    h('div', null, h('h1', null, icon('book', { size: 22 }), ' ', G.UI.title), h('p', null, G.UI.subtitle)),
    h('div', { class: 'head-actions guide-actions' }, searchInput, printBtn(false), printBtn(true)));
  const toc = h('nav', { class: 'guide-toc', 'aria-label': G.UI.contents, 'data-testid': 'guide-toc' });
  const main = h('div', { class: 'guide-main', 'data-testid': 'guide-main', 'aria-live': 'polite' });
  const page = h('div', { class: 'guide', 'data-testid': 'guide' }, head, h('div', { class: 'guide-body' }, toc, main));
  root.append(page);

  const goto = (id, section = null) => {
    const hash = `#guide?c=${encodeURIComponent(id)}${section ? `&s=${encodeURIComponent(section)}` : ''}`;
    if (location.hash !== hash) history.pushState(null, '', hash);
    chapterId = id;
    query = '';
    searchInput.value = '';
    mode = 'chapter';
    draw(section);
  };

  function drawToc() {
    clear(toc).append(h('div', { class: 'guide-toc-title' }, G.UI.contents),
      h('ol', null, ...G.CHAPTERS.map((c) => h('li', null, h('a', {
        href: `#guide?c=${c.id}`, 'data-testid': `guide-toc-${c.id}`, 'aria-current': c.id === chapterId && !query ? 'page' : null,
        onclick: (e) => { e.preventDefault(); goto(c.id); },
      }, c.title)))));
  }

  // A block of a section.
  function block([type, v]) {
    if (type === 'p') return h('p', null, ...rich(v));
    if (type === 'steps') return h('ol', { class: 'guide-steps' }, ...v.map((s) => h('li', null, ...rich(s))));
    if (type === 'list') return h('ul', { class: 'guide-list' }, ...v.map((s) => h('li', null, ...rich(s))));
    if (type === 'tip' || type === 'warn' || type === 'risk') {
      const tone = { tip: 'info', warn: 'warn', risk: 'bad' }[type];
      return h('aside', { class: `banner ${tone} guide-callout`, 'data-testid': `guide-${type}` }, icon(type === 'tip' ? 'info' : 'alert'),
        h('div', { class: 'grow' }, h('b', { class: 'guide-callout-title' }, type === 'tip' ? G.UI.goodToKnow : G.UI.watchOut), ' ', ...rich(v)));
    }
    if (type === 'table') {
      return h('div', { class: 'table-wrap guide-table-wrap' }, h('table', { class: 'table guide-table' },
        h('thead', null, h('tr', null, ...v.head.map((c) => h('th', null, ...rich(c))))),
        h('tbody', null, ...v.rows.map((r) => h('tr', null, ...r.map((c, i) => h(i === 0 ? 'th' : 'td', i === 0 ? { scope: 'row' } : null, ...rich(c))))))));
    }
    if (type === 'diagram') {
      const d = diagram(v, G.DIAGRAMS[v], facts);
      if (!d) return null;
      return h('figure', { class: 'gd', 'data-testid': 'guide-diagram', 'data-id': v }, d.svg,
        h('details', { class: 'gd-alt' }, h('summary', null, G.UI.textVersion), h('ol', null, ...d.alt.map((line) => h('li', null, tx(line))))));
    }
    if (type === 'do') {
      const target = DO_TARGETS[v];
      if (!target || !pageOn(ctx.settings, target.page)) return null;
      return h('p', { class: 'guide-do' }, h('a', {
        class: 'btn sm primary', href: hrefOf(target.page, target.params || null), 'data-testid': 'guide-do', 'data-target': v,
      }, icon('arrowRight', { size: 14 }), `${G.UI.doIt}: ${G.DO[v]}`));
    }
    if (type === 'services') return facts.hasServices ? v.map(block) : null;
    if (type === 'noServices') return facts.hasServices ? null : v.map(block);
    return null;
  }

  function section(chapter, s) {
    return h('section', { class: 'guide-section', id: `gs-${chapter.id}-${s.id}`, 'data-testid': 'guide-section', 'data-section': s.id, 'data-chapter': chapter.id },
      h('h3', null, s.title), ...s.blocks.map(block).flat(Infinity).filter(Boolean));
  }

  function chapterEl(chapter, n, { nav = true } = {}) {
    const i = G.CHAPTERS.indexOf(chapter);
    const prev = G.CHAPTERS[i - 1];
    const next = G.CHAPTERS[i + 1];
    const link = (c, testId, label, iconName) => h('a', {
      class: `btn guide-nav-${testId}`, href: `#guide?c=${c.id}`, 'data-testid': `guide-${testId}`, onclick: (e) => { e.preventDefault(); goto(c.id); main.scrollIntoView?.({ block: 'start' }); },
    }, iconName === 'arrowLeft' ? icon(iconName, { size: 16 }) : null, h('span', null, h('small', null, label), h('b', null, c.title)), iconName === 'arrowRight' ? icon(iconName, { size: 16 }) : null);
    return h('article', { class: 'guide-chapter', 'data-testid': 'guide-chapter', 'data-chapter': chapter.id },
      h('div', { class: 'guide-kicker' }, fill(G.UI.chapter, { n })),
      h('h2', null, chapter.title),
      h('p', { class: 'guide-lead' }, ...rich(chapter.lead)),
      ...chapter.sections.map((s) => section(chapter, s)),
      nav ? h('div', { class: 'guide-nav' }, prev ? link(prev, 'prev', G.UI.previous, 'arrowLeft') : h('span'), next ? link(next, 'next', G.UI.next, 'arrowRight') : h('span')) : null);
  }

  function home() {
    return h('div', { class: 'guide-home', 'data-testid': 'guide-home' },
      h('div', { class: 'cap-grid guide-cards' }, ...G.CHAPTERS.map((c, i) => h('a', {
        class: 'card cap', href: `#guide?c=${c.id}`, 'data-testid': `guide-card-${c.id}`, onclick: (e) => { e.preventDefault(); goto(c.id); },
      }, h('span', { class: 'cap-icon guide-num' }, String(i + 1)), h('span', { class: 'cap-body' }, h('span', { class: 'cap-title' }, c.title), h('span', { class: 'cap-text' }, ...rich(c.lead)))))));
  }

  function results() {
    const found = searchGuide(G, query, facts);
    if (!found) return null;
    const byChapter = G.CHAPTERS.map((c) => [c, c.sections.filter((s) => found.some((f) => f.chapter === c.id && f.section === s.id))]).filter(([, list]) => list.length);
    return h('div', { class: 'guide-results', 'data-testid': 'guide-results', 'data-count': String(found.length) },
      h('p', { class: 'muted', 'data-testid': 'guide-results-count' }, found.length ? fill(G.UI.searchCount, { n: found.length, q: query.trim() }) : fill(G.UI.searchEmpty, { q: query.trim() })),
      ...byChapter.map(([c, list]) => h('div', { class: 'guide-result-chapter', 'data-testid': 'guide-result', 'data-chapter': c.id },
        h('h2', null, h('a', { href: `#guide?c=${c.id}`, onclick: (e) => { e.preventDefault(); goto(c.id); } }, c.title)),
        ...list.map((s) => section(c, s)))));
  }

  function draw(sectionId = null) {
    drawToc();
    const found = query.trim() ? results() : null;
    page.dataset.mode = found ? 'search' : mode;
    if (found) clear(main).append(found);
    else if (mode === 'all') clear(main).append(...G.CHAPTERS.map((c, i) => chapterEl(c, i + 1, { nav: false })));
    else if (!chapterId) clear(main).append(home());
    else {
      const i = G.CHAPTERS.findIndex((c) => c.id === chapterId);
      clear(main).append(chapterEl(G.CHAPTERS[i], i + 1));
    }
    if (sectionId) {
      const target = main.querySelector(`[data-section="${CSS.escape(sectionId)}"]`);
      if (target) {
        target.classList.add('guide-target');
        setTimeout(() => target.scrollIntoView?.({ block: 'start' }), 0);
      }
    }
  }

  // Printed as the browser prints it (styles/app.css @media print): this chapter, or every chapter one after the other.
  function print(all) {
    const before = mode;
    if (all) {
      mode = 'all';
      query = '';
      searchInput.value = '';
      draw();
    }
    const back = () => {
      window.removeEventListener('afterprint', back);
      if (all) {
        mode = before;
        draw();
      }
    };
    window.addEventListener('afterprint', back);
    setTimeout(() => window.print(), 0);
  }

  draw(params.get('s'));
  return {
    destroy() {},
  };
}
