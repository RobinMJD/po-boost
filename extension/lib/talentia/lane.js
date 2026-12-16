// The export's two kinds of Talentia steps kept apart (1.82): opening a window, and reading a window's list. Opening a
// function's window while another window's list is read can make Talentia answer that list empty (1.68,
// lib/talentia/windows.js). Several POs are read at once by an export (lib/companion-snapshot.js collectSnapshot): their
// windows may open together and their lists may be read together, but an opening never runs while a list is read, nor a
// list read while a window opens. First come, first served: a step waits behind any earlier one of the other kind, so
// neither kind waits for ever.
export function createLane() {
  let active = null;
  let running = 0;
  const queue = [];
  const pump = () => {
    while (queue.length && (running === 0 || active === queue[0].kind)) {
      const next = queue.shift();
      active = next.kind;
      running += 1;
      next.start();
    }
  };
  const run = (kind, fn) => new Promise((resolve, reject) => {
    queue.push({
      kind,
      start: () => {
        Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          running -= 1;
          if (!running) active = null;
          pump();
        });
      },
    });
    pump();
  });
  return {
    open: (fn) => run('open', fn),
    list: (fn) => run('list', fn),
    get state() { return { active, running, waiting: queue.length }; },
  };
}
