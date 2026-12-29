// VDoc mixes up HTML pages read at the same moment in one session (an empty page, or one holding several lists): they
// are read one at a time, by every PO Boost tab (they share the session). A Web Lock is held for one page, never for a
// whole refresh; without Web Locks, the queue of this page alone.
const LOCK = 'po-boost-vdoc-page';
const waiting = [];
let running = false;

// Runs `work` in its turn. `first`: the user waits for it, so it goes before the background pages still waiting.
export function inTurn(work, { first = false } = {}) {
  return new Promise((resolve, reject) => {
    const at = first ? waiting.findIndex((job) => !job.first) : -1;
    waiting.splice(at < 0 ? waiting.length : at, 0, { work, first, resolve, reject });
    drain();
  });
}

async function drain() {
  if (running) return;
  running = true;
  // The job is taken once the lock is held, so one the user asks meanwhile still goes first.
  const next = async () => {
    const job = waiting.shift();
    try {
      job.resolve(await job.work());
    } catch (err) {
      job.reject(err);
    }
  };
  while (waiting.length) {
    const locks = globalThis.navigator?.locks;
    try {
      await (locks ? locks.request(LOCK, next) : next());
    } catch {
      // The lock could not be taken: read anyway rather than leave the page unread.
      if (waiting.length) await next();
    }
  }
  running = false;
}
