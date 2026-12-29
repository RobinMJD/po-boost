// What changed in each version (lib/whats-new.js), as Home and Settings & help → Help show it (1.60): this version's
// changes and those of the versions published with it, the earlier ones folded. `heading`: the title's level ('h2' on a page, 'h3' in a card of a tab).
import { h, icon } from './dom.js';
import { t } from '../lib/i18n.js';
import { whatsNew } from '../lib/whats-new.js';

const LINKS = Object.freeze({ 'wn.1780.guide': { href: '#guide', label: 'wn.1780.guideLink' } });

export function whatsNewSection(version, { testId, heading = 'h2' } = {}) {
  const [latest, ...before] = whatsNew(version);
  if (!latest) return null;
  const together = before.filter((e) => e.within === latest.version);
  const earlier = before.filter((e) => !together.includes(e));
  const sub = heading === 'h2' ? 'h3' : 'h4';
  // Their **bold** parts (each entry's title, the names of buttons) and *italic* ones, as text nodes: never as HTML (1.66).
  const rich = (text) => String(text).split(/\*\*(.+?)\*\*/g).flatMap((part, i) => (i % 2 ? [h('strong', null, part)]
    : part.split(/\*(.+?)\*/g).map((bit, j) => (j % 2 ? h('em', null, bit) : bit)))).filter((part) => part !== '');
  // An entry that links to a page (1.78: the Guide).
  const link = (key) => (LINKS[key] ? [' ', h('a', { href: LINKS[key].href, 'data-testid': 'wn-link' }, t(LINKS[key].label))] : []);
  const list = (entry) => h('ul', { class: 'wn-list' }, ...entry.items.map((key) => h('li', null, icon('check', { size: 14, cls: 'ok' }), h('span', null, ...rich(t(key)), ...link(key)))));
  const past = (e) => h('div', { class: 'wn-earlier', 'data-version': e.version }, h(sub, null, `PO Boost ${e.version}`), list(e));
  return h('section', { class: 'card whats-new', 'data-testid': testId },
    h(heading, null, icon('sparkles', { size: heading === 'h2' ? 18 : 16 }), t('hm.whatsNew', { version: latest.version })),
    list(latest), ...together.map(past),
    earlier.length ? h('details', null, h('summary', null, t('hm.earlier')),
      ...earlier.map(past)) : null);
}
