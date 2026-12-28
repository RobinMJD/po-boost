// A period as every page shows it (1.97, lib/attribute-defs.js periodEnds): the year first, the rest of it muted. One
// period on one line; a range as its first period above its last one, joined by a thin line, neither ever cut. Read
// aloud, and copied, as "2026 Q4 to 2027 Q1". Where only one line fits (a filter, a sentence): periodLine.
import { h } from './dom.js';
import { t, getLanguage } from '../lib/i18n.js';
import { periodEnds, shownValue } from '../lib/attribute-defs.js';

export function periodNode(value, lang = getLanguage()) {
  const ends = periodEnds(value, lang);
  if (!ends) return document.createTextNode(String(value ?? ''));
  const words = ({ year, part }) => [year, part ? ['\u00a0', h('span', { class: 'period-part' }, part)] : null];
  if (ends.length === 1) return h('span', { class: 'period', 'data-testid': 'period' }, words(ends[0]));
  return h('span', { class: 'period range', 'data-testid': 'period' },
    h('span', { class: 'period-end' }, words(ends[0])), h('span', { class: 'sr-only' }, ` ${t('at.period.to')} `), h('span', { class: 'period-end' }, words(ends[1])));
}
// The value of an attribute (`def`) as a node: a period as above, anything else in words.
export const valueNode = (def, value, lang = getLanguage()) => (def?.kind === 'period' && value ? periodNode(value, lang) : document.createTextNode(shownValue(def, value, lang)));
