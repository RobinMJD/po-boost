// Tiny DOM helpers and the icon set (paths adapted from Feather Icons, MIT license).
import { afterList } from './list-panel.js';

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') {
        // Through the style object: the policy refuses style attributes (style-src 'self').
        if (typeof v !== 'object') throw new TypeError('h(): style must be an object');
        Object.assign(el.style, v);
      }
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on')) {
        // Listeners only: never an inline handler (a string run as code).
        if (typeof v !== 'function') throw new TypeError(`h(): ${k} must be a function`);
        el.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k in el && typeof v !== 'string' && k !== 'list') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

// Runs `redraw()` and gives the focus back to the control inside `root` that had it: the same element when it is drawn
// again (a search box keeps its caret), else the one drawn in its place (same data-testid and data-tag, in the same row
// data-po). Typing or moving with the keyboard is never interrupted by a list drawn again. While one of its lists is open
// (ui/list-panel.js), or a press is on its way, `root` is drawn again once it closes, or once the press ends.
export const keepFocus = (root, redraw) => {
  const key = String(redraw);
  const draw = () => afterList(root, () => redrawKept(root, redraw), key);
  return afterList(root, () => afterPress(root, draw, key), key);
};

// A press on its way (1.100): drawn again under it, the pressed control is replaced and its click lost. The drawing (the
// latest one of each kind) waits for the press to end, 1.5 s at most from its start. Middle presses too (1.100.2): they
// open a link in a new tab (`auxclick`, made before the drawing as a click is).
const PRESS = 1500;
let pointerDown = false;
let pressedAt = null;
let held = [];
let holdTimer = 0;
function afterPress(root, run, key) {
  held = held.filter((x) => x.root !== root || x.key !== key);
  const left = pressedAt == null ? 0 : pressedAt + PRESS - performance.now();
  if (left <= 0) return run();
  held.push({ root, run, key, shown: root.isConnected });
  holdTimer ||= setTimeout(releaseHeld, left);
  return undefined;
}
function releaseHeld() {
  clearTimeout(holdTimer);
  holdTimer = 0;
  const next = held;
  held = [];
  // Its place may have left the page with the click.
  for (const x of next) if (x.root.isConnected || !x.shown) x.run();
}
globalThis.document?.addEventListener('pointerdown', (e) => {
  pointerDown = true;
  if (e.isPrimary && (e.button === 0 || e.button === 1)) pressedAt = performance.now();
}, true);
for (const type of ['pointerup', 'pointercancel']) {
  globalThis.document?.addEventListener(type, () => {
    pointerDown = false;
    pressedAt = null;
    // After the click this press makes.
    if (held.length) setTimeout(releaseHeld);
  }, true);
}

function redrawKept(root, redraw) {
  const el = document.activeElement;
  if (!el || el === document.body || el === root || !root.contains(el)) return redraw();
  const caret = typeof el.selectionStart === 'number' ? [el.selectionStart, el.selectionEnd, el.selectionDirection] : null;
  const mark = markOf(el);
  // A cell updated in its table (ui/lifecycle.js): the control is looked for in it alone, as companies may share a PO number.
  const cell = el.closest('.lc');
  // One still busy gets the focus back once done (busyClick).
  const rest = el.dataset.busy ? null : focusRest(el);
  const out = redraw();
  let target = el.isConnected && root.contains(el) ? el : null;
  if (!target && mark) target = (cell?.isConnected ? cell : root).querySelector(mark);
  if (!target) rest?.();
  if (target && document.activeElement !== target) {
    target.focus({ preventScroll: true });
    if (target === el && caret) {
      try { el.setSelectionRange(...caret); } catch { /* not a text field */ }
    }
  }
  return out;
}

// What finds a control again once drawn again: its data-testid and data-tag, in its row (data-po). '' without a test id.
function markOf(el) {
  const { testid, tag } = el?.dataset || {};
  if (!testid) return '';
  const po = el.closest('[data-po]')?.dataset.po;
  const self = `[data-testid="${CSS.escape(testid)}"]${tag ? `[data-tag="${CSS.escape(tag)}"]` : ''}`;
  return po ? `[data-po="${CSS.escape(po)}"] ${self}` : self;
}
// Gives the focus back later to `el`, or to the control drawn in its place meanwhile (1.98).
export function focusLater(el) {
  const mark = markOf(el);
  return () => (!el || el.isConnected || !mark ? el : document.querySelector(mark))?.focus?.({ preventScroll: true });
}
// Where the focus goes once a VDoc notice (or the line about its invoices) is gone with `el`, its button that had it
// (1.100.2): the tab shown in its dialog or page, else that page's first link or the page itself. Null for another control.
export function focusRest(el) {
  if (!el?.closest('[data-testid="vdoc-banner"], .pd-vdoc, .pay-banner, .pay-status')) return null;
  const place = el.closest('.modal') || document.getElementById('content');
  return () => (place?.querySelector('[role="tab"][aria-selected="true"]') || place?.querySelector('.page-head a[href]') || place)?.focus({ preventScroll: true });
}

// A button's name when it shows a figure (1.98): what it shows, then what it does ("€1,200. Open the POs of ACME").
export function saidWith(content, name) {
  const shown = [content].flat(3).map((c) => String(c?.textContent ?? c ?? '').trim()).filter(Boolean).join(', ');
  return shown ? `${shown}. ${name}` : name;
}

// Arrow keys, Home and End in a bar of tabs: the tab to show (`ids`: those shown), or null for another key.
export function tabFor(e, ids, tab) {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  const at = ids.indexOf(tab);
  const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ids.length - 1 }[e.key];
  if (next == null) return null;
  e.preventDefault();
  return ids[(next + ids.length) % ids.length];
}

export function debounce(fn, ms) {
  let timer;
  let waiting = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    waiting = args;
    timer = setTimeout(() => {
      waiting = null;
      fn(...args);
    }, ms);
  };
  wrapped.cancel = () => {
    clearTimeout(timer);
    waiting = null;
  };
  // The call waiting, now.
  wrapped.flush = () => {
    if (!waiting) return undefined;
    const args = waiting;
    wrapped.cancel();
    return fn(...args);
  };
  return wrapped;
}

// A date or month field read once whole (1.93.1: each key typed saved it and drew it again under the cursor): a date
// picked applies at once; typed, on Enter or once left for anything outside `group()`, after the click that left it.
// `commit()` reads the fields and does nothing when they did not change.
export function commitWhenWhole(input, commit, group = () => [input]) {
  let typing = false;
  const run = () => {
    typing = false;
    commit();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') run();
    else if (!['Tab', 'Shift', 'Escape'].includes(e.key)) typing = true;
  });
  input.addEventListener('pointerdown', () => { typing = false; });
  input.addEventListener('change', () => { if (!typing) run(); });
  input.addEventListener('blur', (e) => {
    if (group().includes(e.relatedTarget)) return;
    if (!pointerDown) { run(); return; }
    // A press canceled (a touch that scrolls) ends with no pointerup.
    const done = () => {
      for (const type of ['pointerup', 'pointercancel']) document.removeEventListener(type, done, true);
      setTimeout(run);
    };
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, done, true);
  });
  return input;
}

const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  layers: '<path d="m12 2-10 5 10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
  truck: '<path d="M1 3h15v13H1zM16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  helpCircle: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  building: '<path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4M9 9v.01M9 12v.01M9 15v.01M9 18v.01"/>',
  tag: '<path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01"/>',
  package: '<path d="m16.5 9.4-9-5.19M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z"/><path d="M9 10h7M9 14h4"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  link: '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 1 1 0 10h-2M8 12h8"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
  refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  trash: '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  userCheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="m17 11 2 2 4-4"/>',
  userPlus: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="M20 8v6M23 11h-6"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  trendUp: '<path d="M22 7l-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  star: '<path d="M12 2.8l2.84 5.75 6.35.93-4.6 4.48 1.09 6.32L12 17.3l-5.68 2.98 1.09-6.32-4.6-4.48 6.35-.93z"/>',
  starFilled: '<path fill="currentColor" d="M12 2.8l2.84 5.75 6.35.93-4.6 4.48 1.09 6.32L12 17.3l-5.68 2.98 1.09-6.32-4.6-4.48 6.35-.93z"/>',
  sidebarClose: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M16 15l-3-3 3-3"/>',
  sidebarOpen: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M14 9l3 3-3 3"/>',
  trendDown: '<path d="M22 17l-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  wallet: '<path d="M20 12V8H6a2 2 0 0 1 0-4h12v4"/><path d="M4 6v12a2 2 0 0 0 2 2h14v-4"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
  cloud: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  paperclip: '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  eyeOff: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  moreVertical: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  pieChart: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  barChart: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  clipboard: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/>',
  arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  arrowDown: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  arrowUpDown: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
  arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  wand: '<path d="m15 4 5 5M4 20 15 9M9 3v2M3 9h2M19 13v2M13 19h2M6.5 6.5l-1-1"/>',
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>',
  checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m22 4-10 10.01-3-3"/>',
  hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  ghost: '<path d="M9 10h.01M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>',
};

// Each icon as its shapes ([tag, attributes]), read once from PATHS above (PO Boost's own constants): icons are built with
// DOM calls, never from markup.
const SVG = 'http://www.w3.org/2000/svg';
const SHAPES = new Map(Object.entries(PATHS).map(([name, markup]) => [name,
  [...markup.matchAll(/<(path|rect|circle)\s+([^>]*?)\/>/g)].map(([, tag, attrs]) => [tag, [...attrs.matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])])]));

export function icon(name, { size = 18, cls = '' } = {}) {
  const span = document.createElement('span');
  span.className = `icon ${cls}`.trim();
  span.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of [['width', size], ['height', size], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'],
    ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) svg.setAttribute(k, String(v));
  for (const [tag, attrs] of SHAPES.get(name) || []) {
    const shape = document.createElementNS(SVG, tag);
    for (const [k, v] of attrs) shape.setAttribute(k, v);
    svg.append(shape);
  }
  span.append(svg);
  return span;
}

// The PO Boost logo (icons/logo.svg, generated with the toolbar icons by dev/scripts/make-icons.mjs); a local copy's, on
// amber (1.66, ui/install-mark.js, dev/scripts/dev-icons.mjs).
export function logo(size = 36) {
  const span = document.createElement('span');
  span.className = 'logo-mark';
  const img = document.createElement('img');
  const local = document.documentElement.dataset.install === 'local';
  Object.assign(img, { src: local ? 'icons/dev/logo.svg' : 'icons/logo.svg', width: size, height: size, alt: '' });
  img.style.display = 'block';
  span.append(img);
  return span;
}
