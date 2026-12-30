// A page's own notification: a long job over while PO Boost is not in front (ui/export-job.js, ui/attribute-job.js). The
// month-end reminder is the background's (background.js).
import { NOTIFY_PERMISSION } from '../lib/badge.js';
import { whileOurs } from '../lib/store.js';
import { t } from '../lib/i18n.js';

// Only when the browser already lets PO Boost notify (never asked here), and never once another person is signed in
// (1.100), checked last.
export async function notifyAway(id, message) {
  try {
    if (document.visibilityState === 'visible' || !globalThis.chrome?.notifications) return;
    if (!(await chrome.permissions.contains({ permissions: [...NOTIFY_PERMISSION.permissions] }))) return;
    await whileOurs(() => chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: t('app.name'), message, priority: 0 }));
  } catch { /* not said: the chip and the message say it */ }
}
