// "Delete the saved data and start with mine" (1.100, views/locked.js): another person signed in to Talentia, whose
// data cannot mix with the last person's (lib/data-owner.js). Everything personal goes; what is the computer's stays
// (lib/personal-data.js): the organization's settings with their link and key, the language, and the browser's updates.
// Refused while something is being written to Talentia (store.emptyFor), and while a record kept here says that Talentia
// has not confirmed one: a PO's creation, a receipt, a close, a file, a link or an attribute. Only the last person can
// find out, signed in again. A shared note, or a PO's owner, whose result could not be read back keeps no record and does
// not refuse: they were told so then, Talentia has the text or not, and nobody can send it again from here.
import * as store from './store.js';
import { isLocked } from './data-owner.js';
import { UNSAFE_TO_RESEND, Phase } from './talentia/service.js';
import { pendingOf } from './po-links.js';
import { waitingOf } from './po-attributes.js';
import { KEPT } from './personal-data.js';
import { SYNC_KEYS } from './profile-sync-data.js';

const { KEYS } = store;
// Longer ago than this, a receipt, a close or a file not confirmed is asked about no more (lib/receipts.js, lib/store.js).
const OPEN_FOR = 30 * 24 * 3600 * 1000;
const open = (r, now) => (r?.outcome === 'sending' || r?.outcome === 'unknown') && now - (Number(r.at) || 0) < OPEN_FOR;

// How many things were sent to Talentia without its answer known, in what this browser keeps (all keys).
export function unknownSends(stored, now = Date.now()) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const values = (v) => (v && typeof v === 'object' ? Object.values(v) : []);
  return values(stored[KEYS.journals]).filter((j) => j && UNSAFE_TO_RESEND.has(j.phase) && j.phase !== Phase.DONE).length
    + [...list(stored[KEYS.receipts]), ...list(stored[KEYS.closeJournal])].filter((r) => open(r, now)).length
    + values(stored[KEYS.attachmentChecks]).flat().filter((e) => e && (e.state ?? 'unconfirmed') === 'unconfirmed' && now - (Number(e.sentAt) || 0) < OPEN_FOR).length
    + values(pendingOf(stored[KEYS.linkPending])).filter((p) => p.unknownAt > 0).length
    + values(waitingOf(stored[KEYS.attributeWaiting])).filter((w) => w.state === 'unknown').length;
}

export class UnknownSendsError extends Error {
  constructor(count) {
    super('Something was sent to Talentia and its outcome is not known.');
    this.name = 'UnknownSendsError';
    this.count = count;
    this.i18n = { key: 'lk.unknown' };
  }
}

// `generation`: that of the lock the page showed as the person agreed. Throws what it refuses for (store.BusyError,
// UnknownSendsError). Resolves to 'done', or 'gone' when the data was no longer locked, or locked anew since.
export async function startFresh(generation) {
  let gone = false;
  await store.emptyFor({
    check: (stored) => {
      if (!isLocked(stored[KEYS.dataLock]) || stored[KEYS.dataLock].generation !== generation) {
        gone = true;
        throw new Error('The saved data is no longer locked as shown.');
      }
      const count = unknownSends(stored);
      if (count) throw new UnknownSendsError(count);
    },
    next: (stored) => {
      const lock = stored[KEYS.dataLock];
      const lang = lock.lang || stored[KEYS.settings]?.lang;
      return {
        ...Object.fromEntries(KEPT.filter((key) => stored[key] !== undefined).map((key) => [key, stored[key]])),
        ...(lang ? { [KEYS.settings]: { lang } } : {}),
        [KEYS.dataLock]: { generation: lock.generation, locked: false, at: Date.now() },
        // The browser's profile may sync the last person's: nothing read or published before the user says so (Settings).
        [SYNC_KEYS.state]: { v: 2, on: false, paused: true },
      };
    },
  }).catch((err) => {
    if (!gone) throw err;
  });
  return gone ? 'gone' : 'done';
}
