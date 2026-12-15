// "?" beside a screen's title or a dialog's option (1.78): its chapter of the Guide (lib/guide.js HELP_LINKS). On a page,
// the Guide opens in its place; from a dialog, in a new tab, so that nothing being entered is lost.
import { h, icon } from './dom.js';
import { getLanguage } from '../lib/i18n.js';
import { contentOf, fill, guideHref, HELP_LINKS } from '../lib/guide.js';

export function guideLink(key, { dialog = false } = {}) {
  const [chapter, section] = HELP_LINKS[key] || [];
  if (!chapter) return null;
  const G = contentOf(getLanguage());
  const title = fill(G.UI.help, { chapter: G.CHAPTERS.find((c) => c.id === chapter)?.title || G.UI.title });
  const href = guideHref(chapter, section);
  return h('a', {
    class: 'guide-help', href: dialog ? `${globalThis.chrome?.runtime?.getURL?.('app.html') || 'app.html'}${href}` : href, target: dialog ? '_blank' : null,
    rel: dialog ? 'noopener' : null, title, 'aria-label': title, 'data-testid': 'guide-help', 'data-chapter': chapter, 'data-section': section || null,
  }, icon('helpCircle', { size: 15 }));
}
