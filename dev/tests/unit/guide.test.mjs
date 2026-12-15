// The Guide (1.78, lib/guide.js, lib/guide-en.js, lib/guide-fr.js, ui/guide-diagrams.js): every chapter and block in
// English and French, the same shapes; every placeholder known; every diagram drawn with a title, a description and a
// text version; every "Do it now" going to a page PO Boost has; the organization's timings taken from the settings; the
// search; nothing of an organization in its words.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import * as EN from '../../../extension/lib/guide-en.js';
import * as FR from '../../../extension/lib/guide-fr.js';
import { contentOf, guideFacts, fill, plain, shapeOf, blockTexts, searchGuide, DO_TARGETS, HELP_LINKS, CHAPTER_IDS } from '../../../extension/lib/guide.js';
import { PAGES } from '../../../extension/lib/features.js';
import { STAGES, STAGE_FILTERS } from '../../../extension/lib/stages.js';
import { setOrgDefaults } from '../../../extension/lib/org-defaults.js';

// A tiny document for the diagrams: elements with attributes, children and text.
function fakeDocument() {
  const make = (tag) => ({
    tag, attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...nodes) { this.children.push(...nodes); },
    get text() { return this.children.map((c) => (typeof c.text === 'string' ? c.text : c.data ?? '')).join(' '); },
  });
  globalThis.Node = class {};
  globalThis.document = {
    createElementNS: (ns, tag) => Object.setPrototypeOf(make(tag), globalThis.Node.prototype),
    createTextNode: (data) => Object.setPrototypeOf({ data, text: data }, globalThis.Node.prototype),
  };
}
const all = (node, tag) => (node.tag === tag ? [node] : []).concat(...(node.children || []).map((c) => all(c, tag)));

const SETTINGS = {};
const PLACEHOLDERS = ['validationDay', 'fyStart', 'fyLast', 'fyPrevLast', 'yearEndDue', 'services', 'service'];
const textsOf = (lang) => {
  const G = contentOf(lang);
  return [...Object.values(G.UI), ...Object.values(G.DO), ...G.CHAPTERS.flatMap((c) => [c.title, c.lead, ...c.sections.flatMap((s) => [s.title, ...s.blocks.flatMap(blockTexts)])]),
    ...JSON.stringify(G.DIAGRAMS).match(/"(?:[^"\\]|\\.)*"/g)];
};

describe('the Guide\'s words', () => {
  it('has the same chapters, sections and blocks in English and French, and every placeholder is known', () => {
    assert.deepEqual(FR.CHAPTERS.map((c) => c.id), EN.CHAPTERS.map((c) => c.id));
    assert.equal(EN.CHAPTERS.length, 13);
    EN.CHAPTERS.forEach((c, i) => {
      const f = FR.CHAPTERS[i];
      assert.deepEqual(f.sections.map((s) => s.id), c.sections.map((s) => s.id), c.id);
      c.sections.forEach((s, j) => assert.deepEqual(f.sections[j].blocks.map(shapeOf), s.blocks.map(shapeOf), `${c.id}/${s.id}`));
      for (const x of [c.title, c.lead, f.title, f.lead]) assert.ok(x && x.trim(), c.id);
    });
    assert.deepEqual(Object.keys(FR.UI).sort(), Object.keys(EN.UI).sort());
    assert.deepEqual(Object.keys(FR.DO).sort(), Object.keys(EN.DO).sort());
    assert.deepEqual(Object.keys(FR.DIAGRAMS).sort(), Object.keys(EN.DIAGRAMS).sort());
    for (const lang of ['en', 'fr']) {
      for (const text of textsOf(lang)) {
        for (const [, name] of String(text).matchAll(/\{(\w+)\}/g)) assert.ok(PLACEHOLDERS.includes(name) || ['n', 'q', 'chapter'].includes(name), `${lang}: {${name}} in ${text}`);
        assert.equal((String(text).match(/\*\*/g) || []).length % 2, 0, `${lang}: unbalanced bold in ${text}`);
      }
    }
  });

  it('holds nothing of an organization: no address, e-mail, company or person', () => {
    for (const lang of ['en', 'fr']) {
      const text = textsOf(lang).join('\n');
      assert.doesNotMatch(text, /https?:\/\/|www\.|@[a-z]|\.(com|fr|net|org)\b/i, lang);
      assert.doesNotMatch(text, /\b\d{5,}\b/, `${lang}: no PO or company number`);
      assert.doesNotMatch(text, /Paris|SOCIETE/i, lang);
    }
  });

  it('sends every "Do it now" to a page PO Boost has, with a stage and filter it knows; every "?" to a chapter and section', () => {
    const pages = new Set(PAGES.map((p) => p.id));
    for (const [id, target] of Object.entries(DO_TARGETS)) {
      assert.ok(pages.has(target.page), id);
      if (target.page === 'orders') {
        assert.ok(STAGES.includes(target.params.stage), id);
        if (target.params.filter) assert.ok(STAGE_FILTERS[target.params.stage].includes(target.params.filter), id);
      }
      if (target.page === 'settings') assert.ok(['receipts', 'org'].includes(target.params.tab), id);
    }
    const used = EN.CHAPTERS.flatMap((c) => c.sections.flatMap((s) => s.blocks)).flatMap(function flat(b) { return b[0] === 'do' ? [b[1]] : ['services', 'noServices'].includes(b[0]) ? b[1].flatMap(flat) : []; });
    for (const id of used) assert.ok(DO_TARGETS[id], id);
    for (const [key, [chapter, section]] of Object.entries(HELP_LINKS)) {
      const c = EN.CHAPTERS.find((x) => x.id === chapter);
      assert.ok(c && c.sections.some((s) => s.id === section), key);
    }
    assert.deepEqual(CHAPTER_IDS, EN.CHAPTERS.map((c) => c.id));
  });
});

describe('the organization\'s timings, from its settings', () => {
  it('says the fiscal year, its last months, the year-end day and finance\'s day as the settings say, in each language', () => {
    setOrgDefaults(null);
    let f = guideFacts(SETTINGS, { lang: 'en' });
    assert.deepEqual([f.validationDay, f.fyStart, f.fyLast, f.fyPrevLast, f.yearEndDue, f.services, f.hasServices], ['1', 'January', 'December', 'November', 'by December 15', 'none set up', false]);
    f = guideFacts(SETTINGS, { lang: 'fr', services: ['Example tracker'] });
    assert.deepEqual([f.validationDay, f.fyStart, f.fyLast, f.yearEndDue, f.services, f.service], ['1er', 'janvier', 'décembre', 'avant le 15 décembre', 'Example tracker', 'Example tracker']);
    // The organization's defaults, then the user's own.
    setOrgDefaults({ fiscalYearStart: 4, yearEndDay: 0, validationDay: 3 });
    f = guideFacts({}, { lang: 'en' });
    assert.deepEqual([f.validationDay, f.fyStart, f.fyLast, f.fyPrevLast, f.yearEndDue], ['3', 'April', 'March', 'February', 'by its last day, like other months']);
    f = guideFacts({ finance: { fyStart: 7 }, userSet: ['fyStart'] }, { lang: 'en' });
    assert.equal(f.fyLast, 'June');
    setOrgDefaults(null);
    assert.equal(fill('Due {yearEndDue} · {unknown}', { yearEndDue: 'by May 15' }), 'Due by May 15 · {unknown}');
    assert.equal(plain('**Close PO** · *Solder*'), 'Close PO · Solder');
  });
});

describe('the search', () => {
  it('finds sections holding every word, accents and case aside; nothing for one letter', () => {
    const facts = guideFacts({}, { lang: 'fr' });
    const found = searchGuide(contentOf('fr'), 'verrouiller budget', facts);
    assert.ok(found.some((x) => x.chapter === 'receiving' && x.section === 'lock'));
    assert.ok(searchGuide(contentOf('fr'), 'RECEPTION AUTOMATIQUE', facts).some((x) => x.section === 'auto'));
    assert.deepEqual(searchGuide(contentOf('en'), 'zzzz nothing', guideFacts({}, { lang: 'en' })), []);
    assert.equal(searchGuide(contentOf('en'), 'a', {}), null);
  });
});

describe('the diagrams', () => {
  before(fakeDocument);
  it('draws every diagram the chapters use, in each language: a title, a description, its labels and a text version', async () => {
    const { diagram, DIAGRAM_IDS } = await import('../../../extension/ui/guide-diagrams.js');
    const used = new Set(EN.CHAPTERS.flatMap((c) => c.sections.flatMap((s) => s.blocks)).flatMap(function flat(b) { return b[0] === 'diagram' ? [b[1]] : ['services', 'noServices'].includes(b[0]) ? b[1].flatMap(flat) : []; }));
    assert.deepEqual([...used].sort(), [...DIAGRAM_IDS].sort(), 'every diagram used, none missing');
    for (const lang of ['en', 'fr']) {
      const G = contentOf(lang);
      const facts = guideFacts({}, { lang, services: ['Example tracker'] });
      for (const id of DIAGRAM_IDS) {
        const d = diagram(id, G.DIAGRAMS[id], facts);
        assert.equal(d.svg.attrs.role, 'img', id);
        const [title] = all(d.svg, 'title');
        const [desc] = all(d.svg, 'desc');
        assert.ok(title.text.trim() && desc.text.trim(), `${lang}/${id}`);
        assert.equal(d.svg.attrs['aria-labelledby'], `${title.attrs.id} ${desc.attrs.id}`);
        assert.ok(d.alt.length >= 2 && d.alt.every((x) => typeof x === 'string' && x.trim()), `${lang}/${id}`);
        assert.ok(all(d.svg, 'text').length >= 2, `${lang}/${id}: labels`);
        assert.doesNotMatch(JSON.stringify(d.alt) + all(d.svg, 'text').map((x) => x.text).join(' '), /\{\w+\}|undefined/, `${lang}/${id}`);
        // Never a style attribute (the page's policy refuses them): classes only.
        assert.ok(!JSON.stringify(d.svg, (k, v) => (k === 'children' ? v : v)).includes('"style"'), `${lang}/${id}`);
      }
    }
  });
});
