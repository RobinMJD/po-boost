// The first script of PO Boost's page: the application once the organization settings are known (org.js), else the
// setup that asks for them (views/setup.js). A local copy (loaded unpacked) says so first (1.66, ui/install-mark.js).
// Another person signed in to Talentia (1.100, lib/data-owner.js): the locked page alone, before anything personal is read.
import { ORG } from './org.js';
import { markInstall } from './ui/install-mark.js';
import { followGeneration } from './lib/data-owner.js';
import { GENERATION, KEYS, MARK_KEYS, SAID_KEY, adoptMark, markOf } from './lib/store.js';

// The data as this tab opens, read once: what the address may say and which page opens are decided from it, and that page
// works for this data only, or starts again from here. Null: the demo, which has its own.
async function openingMark() {
  if (ORG?.demo) return null;
  const kept = await globalThis.chrome.storage.local.get(MARK_KEYS);
  const other = followGeneration(kept[GENERATION], { keep: [SAID_KEY] });
  // Another person started with theirs (lib/start-fresh.js leaves the lock there, open): this tab's address may name
  // someone of the last person's. Home then.
  if (other && kept[KEYS.dataLock]) globalThis.history.replaceState(null, '', globalThis.location.pathname);
  return markOf(kept);
}

await markInstall();
let mark = null;
let unread = null;
try {
  mark = await openingMark();
} catch (err) {
  unread = err;
}
if (ORG && unread) {
  // Whose data this is, and whether it is locked, is not known: the application must not even load, as it follows and
  // synchronizes from there.
  (await import('./views/data-unread.js')).showReadFailure(unread);
} else if (ORG && !mark?.locked) {
  if (mark) adoptMark(mark);
  await import('./app.js');
} else {
  if (ORG) await (await import('./views/locked.js')).renderLocked(mark);
  else (await import('./views/setup.js')).renderSetup();
  // A PO Boost tab still setting up says it has a dialog open before another one updates (ui/update-prompt.js).
  (await import('./ui/update-prompt.js')).answerUpdateAsks();
}
