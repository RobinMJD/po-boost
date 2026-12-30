// The screen shown alone when what this browser keeps couldn't be read as PO Boost opens (1.100): said, with Reload, and
// nothing started, so nothing is saved over it.
import { setLanguage, t } from '../lib/i18n.js';
import { h, icon, clear } from '../ui/dom.js';

export function showReadFailure(err) {
  // Left in the browser's error list, for support.
  reportError(err);
  setLanguage(navigator.language?.startsWith('fr') ? 'fr' : 'en');
  clear(document.getElementById('content')).append(h('div', { class: 'banner bad', role: 'alert', 'data-testid': 'data-unread' }, icon('alert'),
    h('div', { class: 'grow' }, t('err.dataUnread')),
    h('button', { type: 'button', class: 'btn sm', 'data-testid': 'data-unread-reload', onclick: () => location.reload() }, icon('refresh', { size: 14 }), t('g.reload'))));
}
