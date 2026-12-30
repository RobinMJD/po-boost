import { h, icon, clear, focusLater, focusRest } from './dom.js';
import { t, tn, errorText } from '../lib/i18n.js';
import { whileOurs } from '../lib/store.js';

let toastHost;
const modalStack = [];
let modalSeq = 0;

// Every button that starts asynchronous work runs it once at a time: the button is disabled and shows a spinner until
// the work ends, so a double click never starts it twice. Errors not handled by `fn` are shown as a toast. `quiet`: no
// spinner on the button, when what it started shows its own progress (one loading animation per wait, 1.44.3). A disabled
// button loses the keyboard's focus: it gets it back, unless the focus went elsewhere or a dialog opened over it (1.98). A
// VDoc notice's button that is gone by then gives it to its page (focusRest, 1.100.2).
export function busyClick(fn, { quiet = false } = {}) {
  return async (event) => {
    const button = event?.currentTarget;
    const back = button && document.activeElement === button ? focusLater(button) : null;
    const dialog = button?.closest('.modal');
    const rest = back && focusRest(button);
    if (button?.dataset.busy === '1') return undefined;
    if (button) {
      button.dataset.busy = '1';
      button.disabled = true;
      if (!quiet) button.classList.add('busy');
      button.setAttribute('aria-busy', 'true');
    }
    try {
      return await fn(event);
    } catch (err) {
      toast(errorText(err), 'bad', 6000);
      return undefined;
    } finally {
      if (button) {
        delete button.dataset.busy;
        button.disabled = false;
        button.classList.remove('busy');
        button.removeAttribute('aria-busy');
      }
      if (back && document.activeElement === document.body && !(modalStack.length && !modalStack.at(-1).el.contains(button))) back();
      if (rest && document.activeElement === document.body && (modalStack.at(-1)?.el || null) === dialog) rest();
    }
  };
}

// Removes the messages `drop` selects (all by default).
function dismissToasts(drop = () => true) {
  for (const el of [...(toastHost?.children || [])]) if (drop(el)) el.remove();
}

// Where messages show: there from the start (1.98), since screen readers say what is added to a live region they know.
export function toastRegion() {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  return toastHost;
}

// `action`: { label, run, testId } — a button in the message (Undo), which then goes.
export function toast(message, kind = 'ok', ms = 3200, { action = null } = {}) {
  toastRegion();
  // At most three messages, the same one never twice, and a click dismisses one.
  for (const old of [...toastHost.children]) if (old.dataset.message === String(message)) old.remove();
  while (toastHost.children.length >= 3) toastHost.firstChild.remove();
  const actionBtn = action ? h('button', {
    type: 'button', class: 'toast-action', 'data-testid': action.testId || 'toast-action',
    onclick: (e) => {
      e.stopPropagation();
      el.remove();
      Promise.resolve().then(action.run).catch((err) => toast(String(err?.message || err), 'bad', 6000));
    },
  }, action.label) : null;
  const el = h('div', { class: `toast ${kind}`, 'data-kind': kind, 'data-message': String(message), title: t('g.dismiss'), onclick: () => el.remove() },
    icon(kind === 'bad' ? 'alert' : kind === 'info' ? 'info' : 'check', { size: 18 }), h('span', null, message), actionBtn);
  toastHost.append(el);
  // Kept while pointed at or focused (1.98): time to read it, and to reach its button.
  const leave = () => { if (el.matches?.(':hover, :focus-within')) setTimeout(leave, 1000); else el.remove(); };
  setTimeout(leave, ms);
}

// Every write to the clipboard: `write(clipboard)` gives its promise. Not once another person is signed in (1.100):
// StaleDataError.
export async function toClipboard(write) {
  await (await whileOurs(() => ({ answer: write(navigator.clipboard) }))).answer;
}

// Copies `text`, then says so (`done`), or that the clipboard refused it.
export async function copyText(text, done = t('g.copied')) {
  try {
    await toClipboard((clip) => clip.writeText(text));
    toast(done);
  } catch {
    toast(t('g.copyFailed'), 'bad', 6000);
  }
}

// Modal dialog with focus management. `dismissible` can be turned off while writes run.
// Dialogs stack: Escape, Tab and a click outside only concern the dialog on top. A part of a dialog marked
// data-escape="own" (an edit in progress) handles Escape itself: Escape there cancels the edit, not the dialog.
// `help` (1.78): a "?" link to the Guide, beside the title. `headExtra` (1.83): drawn after the title, in the head.
export function openModal({ title, content, footer = [], size = '', dismissible = true, onClose, testId, help = null, headExtra = null } = {}) {
  const back = focusLater(document.activeElement);
  const titleId = `modal-title-${++modalSeq}`;
  const titleEl = h('h2', { id: titleId }, title || '');
  const closeBtn = h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': t('g.close'), title: t('g.close'), 'data-testid': 'modal-close', onclick: () => api.close() }, icon('x'));
  const body = h('div', { class: 'modal-body' });
  const foot = h('div', { class: 'modal-foot' });
  const dialog = h('div', { class: `modal ${size}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, 'data-testid': testId || null },
    h('div', { class: 'modal-head' }, titleEl, headExtra, help ? h('span', { class: 'modal-help' }, help) : null, closeBtn), body, foot);
  // The second click of the double click that opened the dialog may land outside it: it does not close it. Nor does it
  // act in it: a box ticked unseen, or a button of the dialog pressed without being read.
  const openedAt = Date.now();
  // Said on the dialog: until when a key's activation is not taken (the browser tests wait for it).
  dialog.dataset.keysFrom = String(openedAt + 400);
  // Nor does a keyboard activation right after it opened (Enter still down from the button that opened it: 1.47.1).
  dialog.addEventListener('click', (e) => {
    if ((e.detail > 1 && Date.now() - openedAt < 800) || (e.detail === 0 && e.isTrusted && Date.now() - openedAt < 400)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  const backdrop = h('div', {
    class: 'modal-backdrop',
    onmousedown: (e) => { if (e.target === backdrop && canDismiss && isTop() && Date.now() - openedAt > 450) api.close(); },
  }, dialog);
  let canDismiss = dismissible;
  let closed = false;
  const isTop = () => modalStack[modalStack.length - 1] === api;

  function onKey(e) {
    if (!isTop()) return;
    // A held Enter repeats: it never presses a dialog's button (a confirmation answered without being read).
    if (e.key === 'Enter' && e.repeat && e.target instanceof Element && dialog.contains(e.target) && e.target.closest('button, a, [role="menuitem"]')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape') {
      if (e.target instanceof Element && e.target.closest('[data-escape="own"]') && dialog.contains(e.target)) return;
      e.stopPropagation();
      if (canDismiss) api.close();
    }
    if (e.key === 'Tab') {
      const focusables = [...dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter((el) => !el.disabled && el.tabIndex >= 0 && el.offsetParent);
      const at = document.activeElement;
      const next = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      // The browser moves the focus while one is left that way: from a part only the page focuses too. Otherwise, or from
      // outside the dialog, it goes round.
      if (dialog.contains(at) && focusables.some((el) => el !== at && at.compareDocumentPosition(el) & next)) return;
      e.preventDefault();
      hold(e.shiftKey ? focusables[focusables.length - 1] : focusables[0]);
    }
  }
  // The dialog itself takes the focus when nothing in it can.
  function hold(el) {
    el?.focus();
    if (dialog.contains(document.activeElement)) return;
    dialog.tabIndex = -1;
    dialog.focus({ preventScroll: true });
  }

  const api = {
    el: dialog,
    setTitle(text) { titleEl.textContent = text; },
    setContent(node) { clear(body).append(node); },
    setFooter(nodes) { clear(foot).append(...nodes.filter(Boolean)); foot.hidden = !nodes.filter(Boolean).length; },
    setDismissible(d) { canDismiss = d; closeBtn.disabled = !d; },
    get open() { return !closed; },
    close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      modalStack.splice(modalStack.indexOf(api), 1);
      backdrop.remove();
      // Back where it was, without moving the page (the page behind may have been drawn again meanwhile).
      back();
      onClose?.();
    },
  };
  dismissToasts((el) => el.dataset.kind !== 'bad');
  modalStack.push(api);
  api.setContent(content || h('div'));
  api.setFooter(footer);
  api.setDismissible(dismissible);
  document.addEventListener('keydown', onKey, true);
  document.body.append(backdrop);
  // The dialog's first focus, once drawn, unless the user is already in it (a quick click or Tab must keep its place).
  // A disabled button takes no focus: it would stay on the page behind.
  setTimeout(() => {
    if (closed || dialog.contains(document.activeElement)) return;
    hold(dialog.querySelector('[autofocus]:not(:disabled)') || dialog.querySelector('.modal-foot .btn.primary:not(:disabled)') || closeBtn);
  }, 30);
  return api;
}

export function confirmDialog({ title, text, confirmLabel = t('g.ok'), cancelLabel = t('g.cancel'), danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); m.close(); } };
    const m = openModal({
      title, size: 'sm', content: h('p', { style: { margin: '4px 0 0' } }, text),
      onClose: () => { if (!done) { done = true; resolve(false); } },
    });
    m.setFooter([
      cancelLabel === null ? null : h('button', { type: 'button', class: 'btn', 'data-testid': 'confirm-cancel', onclick: () => finish(false) }, cancelLabel),
      h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, 'data-testid': 'confirm-ok', onclick: () => finish(true) }, confirmLabel),
    ]);
  });
}

// Where data is still on its way (1.49): a small turning refresh icon in its place, said to screen readers and on hover
// (`label`); gone once the data is there, or known to be missing. Each one marks where data will appear: several can
// turn at once (the spinner rule of 1.44.3 is for waits, not for these).
export function dataWait(label, { testId = 'data-wait' } = {}) {
  return h('span', { class: 'data-wait', role: 'status', 'aria-label': label, 'data-tip': label, 'data-testid': testId }, icon('refresh', { size: 12 }));
}

export function promptDialog({ title, label, value = '', maxLength = 80 }) {
  return new Promise((resolve) => {
    let done = false;
    const id = `prompt-input-${++modalSeq}`;
    const input = h('input', { id, class: 'input', value, maxLength, autofocus: true, 'data-testid': 'prompt-input' });
    const finish = (v) => { if (!done) { done = true; resolve(v); m.close(); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim()) finish(input.value.trim()); });
    // Save is only offered for a non-empty value.
    input.addEventListener('input', () => { saveBtn.disabled = !input.value.trim(); });
    const m = openModal({
      title, size: 'sm', content: h('div', { class: 'field' }, h('label', { for: id }, label), input),
      onClose: () => { if (!done) { done = true; resolve(null); } },
    });
    const saveBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'prompt-save', disabled: !String(value).trim(), onclick: () => input.value.trim() && finish(input.value.trim()) }, t('g.save'));
    m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'prompt-cancel', onclick: () => finish(null) }, t('g.cancel')), saveBtn]);
    setTimeout(() => input.select(), 40);
  });
}

// Dropdown menu anchored to a button; `build(close)` returns the menu items (nodes). Listeners exist only while it is open.
export function attachMenu(button, build) {
  const menu = h('div', { class: 'menu', role: 'menu', hidden: true });
  const wrap = h('div', { class: 'menu-wrap' });
  button.replaceWith(wrap);
  wrap.append(button, menu);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  let seq = 0;
  const items = () => [...menu.querySelectorAll('.menu-item:not([disabled])')];

  function onDocMouseDown(e) { if (!wrap.contains(e.target)) closeMenu(); }
  // Tab past its last action: closed behind the focus (1.98).
  wrap.addEventListener('focusout', (e) => { if (!menu.hidden && e.relatedTarget && !wrap.contains(e.relatedTarget)) closeMenu(); });
  function onDocKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeMenu();
      button.focus();
      return;
    }
    // Home and End stay the text's own in a field of the menu.
    if (!['ArrowDown', 'ArrowUp', ...(e.target.matches?.('input, textarea') ? [] : ['Home', 'End'])].includes(e.key)) return;
    const list = items();
    if (!list.length) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length - 1 : i - 1);
    list[next].focus();
  }

  // Moved sideways when a window's edge would cut it.
  function keepInside() {
    menu.style.translate = '';
    const { left, right } = menu.getBoundingClientRect();
    const by = left < 8 ? 8 - left : Math.min(0, document.documentElement.clientWidth - 8 - right);
    if (by) menu.style.translate = `${by}px`;
  }

  async function openMenu() {
    const my = ++seq;
    clear(menu).append(h('div', { class: 'combo-msg' }, h('span', { class: 'spinner' })));
    menu.hidden = false;
    menu.setAttribute('aria-label', button.getAttribute('aria-label') || button.textContent.trim());
    keepInside();
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onDocKey, true);
    try {
      const nodes = await build(() => closeMenu());
      if (my === seq && !menu.hidden) clear(menu).append(...nodes);
    } catch (err) {
      if (my === seq && !menu.hidden) clear(menu).append(h('div', { class: 'combo-msg' }, icon('alert', { size: 16 }), h('span', null, errorText(err))));
    }
    if (my === seq && !menu.hidden) keepInside();
  }
  function closeMenu() {
    seq++;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDocMouseDown);
    document.removeEventListener('keydown', onDocKey, true);
  }
  button.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
  return { close: closeMenu, wrap };
}

// A link styled as a button, opening in a new tab. One click, one tab: a double click (or another click within 1.5 s)
// does not open a second one.
export function linkButton({ href, label, iconName = 'external', cls = 'btn sm', title, testId }) {
  const a = h('a', { class: cls, href, target: '_blank', rel: 'noopener', title: title || null, 'data-testid': testId || null },
    iconName ? icon(iconName, { size: 14 }) : null, label);
  a.addEventListener('click', (e) => {
    const now = Date.now();
    if (now - Number(a.dataset.openedAt || 0) < 1500) {
      e.preventDefault();
      return;
    }
    a.dataset.openedAt = String(now);
  });
  return a;
}

// `tag`: an optional node after the title (e.g. the PO Boost tag), kept whole while a long title is cut.
export function menuItem({ iconName, title, subtitle, onClick, testId, tag }) {
  const head = tag ? h('span', { class: 'tr' }, h('span', { class: 't' }, title), tag) : h('span', { class: 't' }, title);
  return h('button', { type: 'button', class: 'menu-item', role: 'menuitem', onclick: onClick, 'data-testid': testId || null },
    iconName ? icon(iconName, { size: 16 }) : null,
    h('span', { class: 'grow' }, head, subtitle ? h('span', { class: 's' }, subtitle) : null));
}

// Waiting for Talentia: the steps it goes through (live, from the service's progress events for `task`), the time
// spent, a progress bar and placeholder rows of what is coming. Opened midway, it shows the steps already done. One
// animation: the title's spinner; the step running is marked, the bar fills, the placeholder rows stay still.
// `steps`: [[id, label]]. Stops by itself once removed from the page, or when never put on it (a list drawn again
// meanwhile).
export function progressPanel({ service, task, title, steps, testId, rows = 4, framed = true }) {
  const known = service.progressState?.[task];
  const startedAt = known && !known.finished ? known.startedAt : Date.now();
  const clock = h('span', { class: 'pp-clock', 'data-testid': testId ? `${testId}-clock` : null }, elapsed(0));
  const note = h('div', { class: 'pp-note', hidden: true });
  const fill = h('span', { class: 'pp-fill' });
  const items = new Map(steps.map(([id, label]) => [id, h('li', { 'data-step': id, 'data-status': 'pending' },
    h('span', { class: 'pp-ic' }), h('span', { class: 'pp-label' }, label), h('span', { class: 'pp-detail' }))]));
  const widths = [9, 30, 20, 11, 9, 13];
  const skeleton = h('div', { class: 'pp-skeleton', 'aria-hidden': 'true' },
    ...Array.from({ length: rows }, (_, r) => h('div', { class: 'pp-row', style: { opacity: String(1 - r * 0.18) } },
      ...widths.map((w) => h('span', { style: { width: `${w}%` } })))));
  const el = h('div', { class: framed ? 'card pp' : 'pp', role: 'status', 'aria-live': 'polite', 'data-testid': testId || null },
    h('div', { class: 'pp-head' }, h('span', { class: 'spinner' }), h('b', null, title), clock),
    h('div', { class: 'pp-bar' }, fill),
    h('ol', { class: 'pp-steps' }, ...items.values()), note, skeleton);

  function set(id, status, detail = {}) {
    const li = items.get(id);
    if (!li) return;
    li.dataset.status = status;
    const ic = li.querySelector('.pp-ic');
    clear(ic).append(icon(status === 'running' ? 'arrowRight' : status === 'done' ? 'check' : status === 'failed' ? 'alert' : status === 'skipped' ? 'info' : 'clock', { size: 14 }));
    li.querySelector('.pp-detail').textContent = detail.count != null && status === 'done' ? tn('pp.count', detail.count)
      : status === 'failed' ? t('pp.failed') : status === 'skipped' ? t('pp.skipped') : '';
    const finished = [...items.values()].filter((x) => ['done', 'failed', 'skipped'].includes(x.dataset.status)).length;
    const running = [...items.values()].some((x) => x.dataset.status === 'running') ? 0.5 : 0;
    fill.style.width = `${Math.max(6, Math.round(((finished + running) / items.size) * 100))}%`;
  }
  for (const id of items.keys()) set(id, 'pending');
  for (const [id, s] of Object.entries(known && !known.finished ? known.steps : {})) set(id, s.status, s);

  const onProgress = (e) => { if (e.detail.task === task) set(e.detail.step, e.detail.status, e.detail); };
  service.addEventListener('progress', onProgress);
  // The first tick runs before the panel is put on the page: any later one where it is not there stops it (1.64.1).
  let ticks = 0;
  const tick = () => {
    if (!el.isConnected && (el.dataset.mounted || ticks++ > 0)) return stop();
    if (el.isConnected) el.dataset.mounted = '1';
    const s = Math.floor((Date.now() - startedAt) / 1000);
    clock.textContent = elapsed(s);
    note.hidden = s < 15;
    note.textContent = s >= 45 ? t('pp.verySlow') : t('pp.slow');
  };
  const timer = setInterval(tick, 1000);
  function stop() {
    clearInterval(timer);
    service.removeEventListener('progress', onProgress);
  }
  tick();
  return { el, set, stop };
}

// The connection to Talentia, step by step (while PO Boost connects or reconnects).
export function connectPanel(service, framed = true) {
  return progressPanel({
    service, task: 'connect', title: t('s.connecting'), testId: 'connect-progress', framed,
    steps: [['session', t('pp.session')], ['user', t('pp.user')], ['form', t('pp.form')]],
  }).el;
}

function elapsed(s) {
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}
