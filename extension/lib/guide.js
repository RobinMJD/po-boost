// The Guide (1.78, views/guide.js): its content in the user's language (lib/guide-en.js, lib/guide-fr.js), what depends
// on the organization filled in from its settings as the page opens (guideFacts: the receipt days, the fiscal year, the
// services; never a value of an organization in the code), where its "Do it now" buttons go, and its search. Pure.
import * as EN from './guide-en.js';
import * as FR from './guide-fr.js';
import { effectiveOf } from './org-defaults.js';
import { fyLastMonth } from './receipt-months.js';

const BY_LANG = { en: EN, fr: FR };
export const contentOf = (lang) => BY_LANG[lang] || EN;
export const CHAPTER_IDS = Object.freeze(EN.CHAPTERS.map((c) => c.id));

// Where each "Do it now" button goes: a page of PO Boost, with what it should show first. Never a write.
export const DO_TARGETS = Object.freeze({
  newPo: { page: 'new' },
  approvals: { page: 'orders', params: { stage: 'approval' } },
  receiveMonth: { page: 'orders', params: { stage: 'active', filter: 'due' } },
  closed: { page: 'orders', params: { stage: 'closed' } },
  settingsReceipts: { page: 'settings', params: { tab: 'receipts' } },
  settingsOrg: { page: 'settings', params: { tab: 'org' } },
  team: { page: 'team' },
  reports: { page: 'reports' },
});

// The "?" links of PO Boost's screens (views and dialogs): the chapter, and the section, each one opens.
export const HELP_LINKS = Object.freeze({
  newPo: ['create', 'steps'],
  receipt: ['receiving', 'how'],
  lock: ['receiving', 'lock'],
  receipts: ['receiving', 'cancel'],
  receiveMonth: ['receiving', 'how'],
  review: ['services', 'what'],
  closePo: ['ending', 'close'],
  overview: ['finance', 'pages'],
  team: ['roles', 'owners'],
  organization: ['services', 'what'],
  auto: ['receiving', 'auto'],
});
// A chapter's address (and its section's): #guide?c=receiving&s=lock.
export const guideHref = (chapter, section = null) => `#guide?c=${encodeURIComponent(chapter)}${section ? `&s=${encodeURIComponent(section)}` : ''}`;

const MONTHS = { en: 'en-GB', fr: 'fr-FR' };
const monthName = (m, lang) => new Intl.DateTimeFormat(MONTHS[lang] || 'en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m - 1, 1)));
const dayText = (n, lang) => (lang === 'fr' && n === 1 ? '1er' : String(n));

// What the Guide says that depends on the organization, from the settings in use (the user's own, else the
// organization's, else PO Boost's): `services`: the names of the organization's services (none: null).
export function guideFacts(settings, { lang = 'en', services = [] } = {}) {
  const fyStart = effectiveOf(settings, 'fyStart');
  const last = fyLastMonth(fyStart);
  const prevLast = ((last + 10) % 12) + 1;
  const yearEndDay = effectiveOf(settings, 'yearEndDay');
  const validationDay = effectiveOf(settings, 'validationDay');
  const fyLast = monthName(last, lang);
  const yearEndDue = yearEndDay === 0
    ? (lang === 'fr' ? 'avant son dernier jour, comme les autres mois' : 'by its last day, like other months')
    : (lang === 'fr' ? `avant le ${dayText(yearEndDay, lang)} ${fyLast}` : `by ${fyLast} ${yearEndDay}`);
  const names = services.filter(Boolean);
  return {
    validationDay: dayText(validationDay, lang),
    fyStart: monthName(fyStart, lang),
    fyLast,
    fyPrevLast: monthName(prevLast, lang),
    yearEndDue,
    services: names.length ? names.join(', ') : contentOf(lang).UI.servicesNone,
    service: names[0] || (lang === 'fr' ? 'le service' : 'the service'),
    hasServices: names.length > 0,
    fyStartMonth: fyStart,
    lang,
  };
}

// A text with its {placeholders} filled from `facts` (an unknown one left as it is).
export const fill = (text, facts = {}) => String(text).replace(/\{(\w+)\}/g, (m, k) => (facts[k] != null ? String(facts[k]) : m));
// A text without its **bold** marks, for searching and for a diagram's text version.
export const plain = (text) => String(text).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');

// Every text of a block, flat (to search it).
export function blockTexts(block) {
  const [type, v] = block;
  if (type === 'diagram' || type === 'do') return [];
  if (type === 'services' || type === 'noServices') return v.flatMap(blockTexts);
  if (type === 'table') return [...v.head, ...v.rows.flat()];
  return Array.isArray(v) ? v : [v];
}

// The sections whose words hold every word of `query` (accents and case aside): [{ chapter, section }].
export function searchGuide(content, query, facts = {}) {
  const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter((w) => w.length >= 2);
  if (!words.length) return null;
  const out = [];
  for (const chapter of content.CHAPTERS) {
    for (const section of chapter.sections) {
      const text = fold([chapter.title, section.title, ...section.blocks.flatMap(blockTexts)].map((x) => plain(fill(x, facts))).join(' '));
      if (words.every((w) => text.includes(w))) out.push({ chapter: chapter.id, section: section.id });
    }
  }
  return out;
}

// A block's shape, the same in every language (its texts aside): checked by the tests.
export function shapeOf(block) {
  const [type, v] = block;
  if (type === 'diagram' || type === 'do') return `${type}:${v}`;
  if (type === 'services' || type === 'noServices') return `${type}[${v.map(shapeOf).join(',')}]`;
  if (type === 'table') return `table:${v.head.length}x${v.rows.length}:${v.rows.map((r) => r.length).join('.')}`;
  return Array.isArray(v) ? `${type}:${v.length}` : type;
}
