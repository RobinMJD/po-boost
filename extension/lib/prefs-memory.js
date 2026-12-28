// The choices a page remembers across sessions (1.66): its scope, period, status, view… kept in this browser
// (localStorage, one entry for all), not only for the open tab as sessionStorage did. The demo's stay in its page
// (usePrefsStorage). "Delete all data" forgets them (lib/store.js resetAll); a page's "Reset filters" forgets its own.
//   remember('orders.scope', 'all'); recall('orders.scope', 'mine'); forget('orders.scope', 'orders.period');
//   forgetPrefix('orders.'): every choice of a page.
export const PREFS_KEY = 'poBoost.prefs';
// Values are small: a string, a number, a boolean, or a small object (a list's filters).
const MAX_VALUE = 2000;
const MAX_KEYS = 200;

let backing = null;
const storage = () => backing || globalThis.localStorage || null;

// Where they are kept (the demo: its page's storage, lib/demo/engine.js pageStorage); null: localStorage.
export function usePrefsStorage(next) {
  backing = next || null;
  cache = null;
}

let cache = null;
function all() {
  if (cache) return cache;
  try {
    const v = JSON.parse(storage()?.getItem(PREFS_KEY) || 'null');
    cache = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    cache = {};
  }
  return cache;
}

function save(next) {
  cache = next;
  try {
    storage()?.setItem(PREFS_KEY, JSON.stringify(next));
  } catch { /* kept for this page only */ }
}

// Read fresh from the storage (another tab wrote): the next recall sees it.
export function reloadPrefs() {
  cache = null;
}
globalThis.addEventListener?.('storage', (e) => { if (e.key === PREFS_KEY || e.key === null) cache = null; });

export function recall(key, fallback = null) {
  const v = all()[key];
  return v === undefined ? fallback : structuredClone(v);
}

// Everything remembered, for a backup.
export const allPrefs = () => structuredClone(all());

export function remember(key, value) {
  if (value === undefined || value === null) {
    forget(key);
    return;
  }
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return;
  }
  if (text === undefined || text.length > MAX_VALUE) return;
  const current = all();
  if (JSON.stringify(current[key]) === text) return;
  const next = { ...current, [key]: JSON.parse(text) };
  const keys = Object.keys(next);
  if (keys.length > MAX_KEYS) delete next[keys[0] === key ? keys[1] : keys[0]];
  save(next);
}

export function forget(...keys) {
  const current = all();
  if (!keys.some((k) => Object.hasOwn(current, k))) return;
  const next = { ...current };
  for (const k of keys) delete next[k];
  save(next);
}

export function forgetPrefix(prefix) {
  forget(...Object.keys(all()).filter((k) => k.startsWith(prefix)));
}

// Whether any of `keys` is remembered (a page's "Reset filters" shows then).
export const remembers = (...keys) => keys.some((k) => Object.hasOwn(all(), k));

// Forgets them all ("Delete all data").
export function forgetAllPrefs() {
  cache = {};
  try {
    storage()?.removeItem(PREFS_KEY);
  } catch { /* nothing kept */ }
}
