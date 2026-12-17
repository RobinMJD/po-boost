// The organization's article guide (1.88, lib/org-config.js `articleGuide`): which budget heading and category each of
// Talentia's articles (a PO line's fkArticle) is for, as its controllers publish it, shown beside the articles where
// PO Boost helps pick one (views/new-po.js) and in full (ui/article-guide.js). Pure: nothing stored, nothing sent.
import { fold } from './org-config.js';

// An article's code as compared: case and outer spaces aside.
export const guideKey = (code) => String(code ?? '').trim().toUpperCase();

// The guide for `company` (a PO's): null without one, or when its companies do not include it (none listed: all).
export function articleGuideFor(settings, company) {
  const guide = settings?.articleGuide;
  if (!guide?.articles?.length) return null;
  const list = guide.companies || [];
  if (!list.length) return guide;
  const c = guideKey(company);
  return c && list.some((x) => guideKey(x) === c) ? guide : null;
}

// The guide for any of `companies` (the user's): what the reference opens on outside a PO.
export function articleGuideForAny(settings, companies) {
  const guide = settings?.articleGuide;
  if (!guide?.articles?.length) return null;
  if (!guide.companies?.length) return guide;
  return (companies || []).some((c) => articleGuideFor(settings, c)) ? guide : null;
}

const indexes = new WeakMap();
// The guide's row for an article's code, or null.
export function guideEntry(guide, code) {
  if (!guide?.articles) return null;
  let index = indexes.get(guide);
  if (!index) {
    index = new Map(guide.articles.map((a) => [guideKey(a.article), a]));
    indexes.set(guide, index);
  }
  return index.get(guideKey(code)) || null;
}

// What a row is also found by: its heading, category and description.
export const guideSearchText = (entry) => (entry ? [entry.heading, entry.category, entry.description].filter(Boolean).join(' ') : '');

// Whether `text` holds every word of `query`, accents, case and spacing aside.
export function matchesQuery(text, query) {
  const words = fold(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = fold(text);
  return words.every((w) => hay.includes(w));
}

// The articles' Talentia labels the organization's starter lists name (lineLists items): code → label.
export function guideLabels(settings) {
  const out = new Map();
  for (const l of settings?.lineLists || []) {
    if (l.field !== 'item') continue;
    for (const it of l.items || []) if (it.label && it.label !== it.code && !out.has(guideKey(it.code))) out.set(guideKey(it.code), it.label);
  }
  return out;
}

const byText = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

// The guide's rows matching `query` (code, Talentia label, heading, category, description), by heading: [{ heading, rows:
// [{ article, category, heading, description, label }] }], headings in their number's order ("2.1" before "10.1"), rows by
// code.
export function guideGroups(guide, query = '', labels = new Map()) {
  const groups = new Map();
  for (const a of guide?.articles || []) {
    const label = labels.get(guideKey(a.article)) || '';
    if (!matchesQuery(`${a.article} ${label} ${guideSearchText(a)}`, query)) continue;
    if (!groups.has(a.heading)) groups.set(a.heading, []);
    groups.get(a.heading).push({ ...a, label });
  }
  return [...groups.entries()].sort(([a], [b]) => byText(a, b)).map(([heading, rows]) => ({ heading, rows: rows.sort((x, y) => byText(x.article, y.article)) }));
}
