// Talentia windows being opened (1.68): opening a function's window (lib/talentia/client.js openFunction) while another window's list is
// read can make Talentia answer that list empty (observed 2026-12-10: the entry list, read just after a receipts window
// was opened for "Tous", came back with 0 POs, then 2 again a minute later, the PO still in approval). Every opening is
// counted here, in this tab and, through a BroadcastChannel, in PO Boost's other tabs (they share Talentia's session):
// a list read waits until no window is being opened, then is read again when one was opened meanwhile
// (lib/talentia/engde.js).
const CHANNEL = 'po-boost-talentia-windows';
// An opening another tab announced and never said ended (closed meanwhile) stops counting after this.
const REMOTE_MAX_MS = 15000;
const IDLE_MAX_MS = 20000;

let seq = 0;
let local = 0;
const remote = new Map();
const waiters = new Set();
let channel = null;
try {
  channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  // Outside a browser (Node: the tests), never what keeps the process running.
  channel?.unref?.();
} catch {
  channel = null;
}

const remoteNow = () => {
  const now = Date.now();
  for (const [id, at] of remote) if (now - at > REMOTE_MAX_MS) remote.delete(id);
  return remote.size;
};
const busy = () => local + remoteNow() > 0;
function wake() {
  if (busy()) return;
  for (const w of [...waiters]) w();
}

channel?.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m.id !== 'string') return;
  seq += 1;
  if (m.type === 'begin') remote.set(m.id, Date.now());
  else if (m.type === 'end') remote.delete(m.id);
  wake();
});

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// Runs `open` (a window being opened), counted for its whole time.
export async function counted(open) {
  const id = newId();
  local += 1;
  seq += 1;
  try { channel?.postMessage({ type: 'begin', id }); } catch { /* this tab's count stays right */ }
  try {
    return await open();
  } finally {
    local -= 1;
    seq += 1;
    try { channel?.postMessage({ type: 'end', id }); } catch { /* idem */ }
    wake();
  }
}

// How many openings began or ended so far: a list read compares it before and after.
export const openings = () => seq;

// Resolves once no window is being opened (at most IDLE_MAX_MS later).
export function idle() {
  if (!busy()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, IDLE_MAX_MS);
    waiters.add(done);
  });
}

// Tests: back to nothing counted.
export function resetWindowOpenings() {
  seq = 0;
  local = 0;
  remote.clear();
  for (const w of [...waiters]) w();
}
