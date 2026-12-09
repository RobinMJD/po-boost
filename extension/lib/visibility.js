// Automatic work waits while PO Boost's tab is hidden (1.66): timers skip their turns and reads PO Boost would start by
// itself are held; once the tab shows again, each one held runs once (the last asked of each). Never what the user asked
// for, nor a write or a read already running: only what starts by itself goes through here.
//   whenShown('owners', () => scan())      now, or once the tab shows again
//   const stop = everyWhileShown(fn, ms)   every `ms` while it shows; a turn missed while hidden, once as it shows
//   const stop = onShown(fn)               each time it shows again
const doc = () => globalThis.document;
export const tabHidden = () => doc()?.visibilityState === 'hidden';

const held = new Map();
const shown = new Set();
let bound = null;

function listen() {
  const d = doc();
  if (!d?.addEventListener || bound === d) return;
  bound = d;
  d.addEventListener('visibilitychange', () => {
    if (tabHidden()) return;
    const due = [...held.values()];
    held.clear();
    for (const fn of [...due, ...shown]) {
      try {
        const out = fn();
        if (out && typeof out.catch === 'function') out.catch(() => {});
      } catch { /* the next turn tries again */ }
    }
  });
}

export function whenShown(id, fn) {
  if (!tabHidden()) return fn();
  listen();
  held.set(id, fn);
  return undefined;
}

export function everyWhileShown(fn, ms) {
  const id = Symbol('timer');
  const timer = setInterval(() => whenShown(id, fn), ms);
  return () => {
    clearInterval(timer);
    held.delete(id);
  };
}

export function onShown(fn) {
  listen();
  shown.add(fn);
  return () => shown.delete(fn);
}

// What is held now (the tests, the diagnostics): how many.
export const heldCount = () => held.size;
