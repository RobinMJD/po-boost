// A newer version the browser downloaded and holds (1.94): the browser installs it only once no PO Boost page is open, so
// an open page offers to install it now (ui/update-prompt.js). What is kept in storage.local for it, one key each so that
// a tab's write never undoes another's.
export const UPDATE_KEYS = Object.freeze({
  waiting: 'updateWaiting', // the version the browser holds, said by runtime.onUpdateAvailable (background.js)
  snoozeUntil: 'updateSnoozeUntil', // "Ask me again": no popup before this, in any tab
  checkedAt: 'updateCheckedAt', // the last time the browser was asked to look
  applying: 'updateApplying', // { to, at }: a reload asked for, to check which version came back
  failed: 'updateFailed', // a version a reload did not install: not offered again
});
export const SNOOZE_MS = 10 * 60 * 1000;
// The browser is asked to look when a page opens, then every hour; several pages opened together ask once.
export const CHECK_OPEN_MS = 5 * 60 * 1000;
export const CHECK_EVERY_MS = 60 * 60 * 1000;

// Whether version `v` is newer than `than` (dotted numbers, as a manifest's).
export function isNewer(v, than) {
  if (!/^\d+(\.\d+){0,3}$/.test(String(v))) return false;
  const a = String(v).split('.').map(Number);
  const b = String(than).split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

// The version to offer now, or null: waiting, newer than the one running, not one a reload failed to install, and not
// put off (a date further off than a put-off ever is, the clock set back, does not count).
export function dueVersion(kept, current, now) {
  const v = kept?.[UPDATE_KEYS.waiting];
  if (!isNewer(v, current) || v === kept[UPDATE_KEYS.failed]) return null;
  const until = Number(kept[UPDATE_KEYS.snoozeUntil]) || 0;
  return now < until && until - now <= SNOOZE_MS ? null : v;
}

// The kept versions the running one has reached or passed: to forget.
export const staleKeys = (kept, current) => [UPDATE_KEYS.waiting, UPDATE_KEYS.failed]
  .filter((k) => kept?.[k] !== undefined && !isNewer(kept[k], current));

export const checkDue = (checkedAt, now, every) => !(Number(checkedAt) <= now && now - checkedAt < every);

// After a reload asked for: 'done' when that version or a newer one runs, 'failed' when it still waits.
export const applyOutcome = (applying, current) => (isNewer(applying?.to, current) ? 'failed' : 'done');
