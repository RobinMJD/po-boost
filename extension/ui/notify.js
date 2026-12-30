// A page's own notification: a long job over while PO Boost is not in front (ui/export-job.js, ui/attribute-job.js). The
// month-end reminder is the background's (background.js).
import { NOTIFY_PERMISSION, SETTINGS_KEY, reminderOf } from '../lib/badge.js';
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

// The permission let go once the reminder is off (Settings & help): never after the person who came next turned theirs on
// (1.100), so checked with it. Whether it was. No mark (null): it follows a deletion of this page's own too.
export const letNotifyGo = () => whileOurs(async () => {
  const kept = await chrome.storage.local.get(SETTINGS_KEY);
  if (reminderOf(kept[SETTINGS_KEY]).on) return false;
  await chrome.permissions.remove({ permissions: [...NOTIFY_PERMISSION.permissions] });
  return true;
}, null);
