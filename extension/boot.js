// The first script of PO Boost's page: the application once the organization settings are known (org.js), else the
// setup that asks for them (views/setup.js). A local copy (loaded unpacked) says so first (1.66, ui/install-mark.js).
// Another person signed in to Talentia (1.100, lib/data-owner.js): the locked page alone, before anything personal is read.
import { ORG } from './org.js';
import { markInstall } from './ui/install-mark.js';
import { readLock, followGeneration } from './lib/data-owner.js';
import { GENERATION } from './lib/store.js';
import { SAID_KEY } from './ui/org-links.js';

async function isLockedPage() {
  if (!ORG || ORG.demo) return false;
  try {
    const local = globalThis.chrome.storage.local;
    followGeneration((await local.get(GENERATION))[GENERATION], { keep: [SAID_KEY] });
    return !!(await readLock(local));
  } catch {
    return false; // the storage does not answer: the application says so
  }
}

await markInstall();
if (ORG && !(await isLockedPage())) await import('./app.js');
else {
  if (ORG) await (await import('./views/locked.js')).renderLocked();
  else (await import('./views/setup.js')).renderSetup();
  // A PO Boost tab still setting up says it has a dialog open before another one updates (ui/update-prompt.js).
  (await import('./ui/update-prompt.js')).answerUpdateAsks();
}
