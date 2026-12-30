// A Talentia PO's attachments ("Pièces jointes") in PO details: what Talentia holds, and files to add. Talentia answers
// every upload in the same way, kept or not (observed: an Outlook .msg left out after "uploaded"), so a file is only
// called added once Talentia's own list shows it; otherwise the user is told why, and what to do instead.
import { h, icon } from './dom.js';
import { toast, confirmDialog } from './components.js';
import { downloadBlob } from './exports.js';
import { t, tn, getLanguage, errorSummary } from '../lib/i18n.js';
import { displayDateTime, numberFormat, localeOf } from '../lib/format.js';
import { settleUploads } from '../lib/talentia/service.js';
import * as store from '../lib/store.js';

// Over this size a file left out is more likely too large than of the wrong format (Talentia's limit is not known).
const LARGE = 10 * 1024 * 1024;

export function fileSize(bytes, lang = getLanguage()) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const fr = lang === 'fr';
  if (bytes < 1024) return `${bytes} ${fr ? 'o' : 'B'}`;
  const fmt = (v, digits) => numberFormat(localeOf(lang), { maximumFractionDigits: digits }).format(v);
  if (bytes < 1024 * 1024) return `${fmt(bytes / 1024, 0)} ${fr ? 'Ko' : 'KB'}`;
  return `${fmt(bytes / (1024 * 1024), 1)} ${fr ? 'Mo' : 'MB'}`;
}

const extOf = (name) => (/\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''))?.[1] || '').toLowerCase();

// A file's name as shown (1.64.4): without the characters that reorder or hide text (bidi controls, C0 and C1 controls),
// so that a colleague's "Quote_\u202Efdp.html" reads "Quote_fdp.html", never "Quote_lmth.pdf". The name as Talentia has
// it stays the file's for everything else (matching Talentia's list, the type it is shown as).
const HIDING = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
export const shownName = (name) => String(name ?? '').replace(/[\t\r\n]+/g, ' ').replace(HIDING, '');

// The name a file is saved under (1.64.4): as shown, made safe for Windows, macOS and Linux as exports' names are
// (lib/backup.js exportFileName): no folder, no character a system refuses, no device name (CON, LPT1…), not hidden,
// not too long, with its real extension.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const MAX_NAME_BYTES = 240;
export function savedName(name) {
  const clean = String(name ?? '').normalize('NFC').replace(/[\t\r\n]+/g, ' ').replace(INVISIBLE, '')
    .replace(/"/g, '\'').replace(/[<>:/\\|?*]/g, '-').replace(/\s+/g, ' ').replace(/-{2,}/g, '-')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(clean)?.[0] || '';
  let base = clean.slice(0, clean.length - ext.length);
  const bytes = (s) => new TextEncoder().encode(s).length;
  while (base && bytes(base + ext) > MAX_NAME_BYTES) base = [...base].slice(0, -1).join('').replace(/[\s.]+$/, '');
  const file = base ? `${base}${ext}` : `PO Boost${ext}`;
  return RESERVED.test(file.split('.')[0].trimEnd()) ? `_${file}` : file;
}

// Why Talentia did not keep a file, and what to do instead.
export function refusedText(file) {
  const ext = extOf(file.name);
  if (ext === 'msg') return t('att.refusedMsg');
  if (file.size > LARGE) return t('att.refusedLarge', { size: fileSize(file.size) });
  return ext ? t('att.refusedFormat', { ext: `.${ext}` }) : t('att.refusedNoExt');
}

// A paperclip by the PO number of a PO with attachments (Talentia's list says so), or null.
export const attachmentFlag = (order) => (order?.hasAttachments
  ? h('span', { class: 'att-flag', role: 'img', title: t('att.has'), 'aria-label': t('att.has'), 'data-testid': 'po-has-attachments' }, icon('paperclip', { size: 13 }))
  : null);

// What went wrong, in one line; the text of Talentia's error page, if any, one click away.
const summaryOf = (err) => errorSummary(err);
const detailsOf = (err) => (err?.detail
  ? h('details', { class: 'att-detail' }, h('summary', null, t('att.details')), h('p', null, err.detail))
  : null);

export const kindIcon = (name) => (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'].includes(extOf(name)) ? 'image' : 'file');

// What the browser shows in a tab, by extension, with the type it is shown as (never what Talentia says: a page or a
// script would run). Anything else is downloaded.
const VIEWABLE = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  txt: 'text/plain;charset=utf-8', csv: 'text/plain;charset=utf-8', log: 'text/plain;charset=utf-8',
};
export const viewTypeOf = (name) => VIEWABLE[extOf(name)] || null;

// A file shown in a new tab: its address lives as long as this page, or ten minutes (enough to read it, or save it from
// the browser's viewer). Not opened once another person is signed in (1.100): StaleDataError.
export const showInTab = (blob, name) => store.whileOurs(() => {
  const url = URL.createObjectURL(new File([blob], savedName(name), { type: viewTypeOf(name) }));
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  if (globalThis.chrome?.tabs?.create) return chrome.tabs.create({ url });
  window.open(url, '_blank', 'noopener');
  return undefined;
});

// A file saved by the browser under its name (made safe, 1.64.4), as any download.
const saveAs = (blob, name) => downloadBlob(savedName(name), new Blob([blob], { type: 'application/octet-stream' }));

// A file of a batch: [mark, label, tone].
const STATES = {
  waiting: [null, 'att.waiting', 'muted'],
  sending: ['spinner', 'att.sending', 'muted'],
  checking: ['spinner', 'att.checking', 'muted'],
  kept: ['check', 'att.kept', 'ok'],
  refused: ['alert', 'att.refused', 'warn'],
  missing: ['alert', 'att.missing', 'warn'],
  duplicate: ['info', 'att.duplicate', 'muted'],
  twice: ['info', 'att.twice', 'muted'],
  skipped: ['x', 'att.notSent', 'bad'],
  unconfirmed: ['alert', 'att.unchecked', 'warn'],
  recent: ['info', 'att.recent', 'muted'],
};

// Why a file of a batch was not added, and what to do.
function whyText(p, order) {
  switch (p.state) {
    case 'refused': return refusedText(p.file);
    case 'missing': return p.error ? t('att.failedWhy', { error: summaryOf(p.error) }) : t('att.missingWhy');
    case 'duplicate': return t('att.duplicateWhy');
    case 'twice': return t('att.twiceWhy');
    case 'skipped': return p.error ? t('att.notSentWhy', { error: reasonOf(p.error, order) }) : t('att.skippedWhy');
    case 'unconfirmed': return p.noAnswer ? t('att.uncheckedWait') : t('att.uncheckedWhy');
    case 'recent': return t('att.recentWhy', { when: displayDateTime(p.previous?.sentAt, getLanguage()) });
    default: return '';
  }
}

const reasonOf = (err, order) => (err?.busy ? t('att.lockBusy', { po: order.number }) : summaryOf(err));

// Files sent and not listed by Talentia, kept in this browser (their name, size and times, never their content): those
// whose outcome is not known yet, until a read of Talentia's list settles them, whether the dialog was closed, the page
// reloaded or another tab sent them; and, for a week, those Talentia did not list (it may still: they are credited then,
// and sending one of them again needs the user's word).
const MAX_CHECKS = 50;
const NOT_LISTED_DAYS = 7;
const NOT_LISTED = ['refused', 'missing'];
const entryOf = (r) => ({
  id: r.id, name: r.file.name, size: r.file.size, known: [...(r.known || [])], sentAt: r.sentAt, endedAt: r.endedAt ?? null,
  noAnswer: !!r.noAnswer, error: r.error ? summaryOf(r.error) : null, state: NOT_LISTED.includes(r.state) ? r.state : 'unconfirmed',
});
// A file still being sent (no end time: another tab, or a page closed meanwhile) is one Talentia has not answered yet.
const rowOf = (e) => ({
  id: e.id, file: { name: String(e.name ?? ''), size: Number(e.size) }, state: NOT_LISTED.includes(e.state) ? e.state : 'unconfirmed', kept: null,
  existing: null, known: new Set(Array.isArray(e.known) ? e.known.map(String) : []), sentAt: e.sentAt, endedAt: e.endedAt ?? e.sentAt,
  noAnswer: !!e.noAnswer || e.endedAt == null, error: e.error ? { message: String(e.error) } : null,
});
const fresher = (e, now) => !NOT_LISTED.includes(e.state) || now - Number(e.sentAt || 0) < NOT_LISTED_DAYS * 24 * 3600 * 1000;

function changeChecks(key, change) {
  return store.update(store.KEYS.attachmentChecks, (all) => {
    const now = Date.now();
    const list = change(Array.isArray(all?.[key]) ? all[key] : []).filter((e) => fresher(e, now)).slice(-MAX_CHECKS);
    const next = { ...(all || {}) };
    if (list.length) next[key] = list;
    else delete next[key];
    return next;
  }, {});
}

// `session`: a promise of the Talentia session that has just viewed this PO (to read without opening another); null to
// open one; false when Talentia offered no view of this PO (so no attachments either).
// `onBusy(busy)`: while files are being sent (the dialog must stay open). `onLoaded()`: Talentia's list read (or not).
// `loading`: the list is still awaited.
// `initialFiles`: files the user chose before the PO existed (New purchase order, 1.32) and confirmed in the review: sent
// as soon as Talentia's list is read, as if added here (not asked again).
export function attachmentsBlock(ctx, order, { session = null, onBusy = () => {}, onLoaded = () => {}, initialFiles = null } = {}) {
  const lang = getLanguage();
  const key = `${order.company || ctx.service.company || ''}:${order.id}`;
  const el = h('div', { class: 'att', 'data-testid': 'po-attachments', 'aria-busy': 'true' });
  const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  // 'waiting' for the PO's view (its lines' read, which PO details shows), then 'loading' Talentia's list.
  let phase = session ? 'waiting' : 'loading';
  let items = [];
  // The list as read last in this page (1.66, TalentiaService.cachedDetail): its names shown while it is read again.
  const known = ctx.service.cachedDetail?.('attachments', order)?.items || null;
  // The last batch: every file while it is sent, then those not added (and files sent before whose outcome is not known
  // yet). What it added is marked in Talentia's list.
  let batch = [];
  let fresh = new Set();
  let stopped = null;
  let reading = false;
  let failure = null;
  let busy = false;
  let disposed = false;
  // The attachment being fetched from Talentia ({ id, how: 'open' | 'save' }): one at a time.
  let fetching = null;
  let queued = initialFiles?.length ? [...initialFiles] : null;
  // A batch waiting for a fetch or a read to end before it is sent: one at a time.
  let waiting = false;
  // Files not sent yet (chosen before the PO existed, or waiting): busy until they are sent or said not sent (1.67.0:
  // the dialog closed meanwhile dropped them), the tab warning before it closes (ctx.attaching). Each reservation is
  // released once, by whoever made it.
  let holds = 0;
  const reserve = () => {
    let done = false;
    holds += 1;
    ctx.attaching = (ctx.attaching || 0) + 1;
    onBusy(true);
    return () => {
      if (done) return;
      done = true;
      holds -= 1;
      ctx.attaching -= 1;
      onBusy(busy || holds > 0);
    };
  };
  let releaseQueued = null;
  // A file sent whose outcome is not known yet: no other file goes until Talentia's list tells (adding it again could
  // add it twice).
  const unsettled = () => batch.some((p) => p.state === 'unconfirmed');
  const keepOf = (r) => (['unconfirmed', ...NOT_LISTED].includes(r.state) ? [{ ...entryOf(r), state: r.state }] : []);
  const journal = {
    pending: async () => (await readStored()).map(rowOf),
    settled: (rows) => changeChecks(key, (list) => list.flatMap((e) => {
      const r = rows.find((x) => x.id === e.id);
      return r ? keepOf(r) : [e];
    })),
    start: (r) => changeChecks(key, (list) => [...list.filter((e) => e.id !== r.id), entryOf(r)]),
    finish: (results) => changeChecks(key, (list) => list.flatMap((e) => {
      const r = results.find((x) => x.id === e.id);
      return r ? keepOf(r) : [e];
    })),
  };
  // Credited on Talentia's evidence only: an attachment of this name and exact size appeared since the file was sent.
  // When more than one did, which one it is cannot be told.
  let unsure = new Set();

  const input = h('input', {
    type: 'file', multiple: true, hidden: true, 'data-testid': 'attachments-input',
    onchange: () => {
      const files = [...input.files];
      input.value = '';
      add(files);
    },
  });
  // Nothing new is taken while files are sent or wait, or the list is read.
  const closed = () => busy || waiting || !!reading;
  const choose = () => { if (!closed() && !unsettled()) input.click(); };

  function say(text) {
    status.textContent = text;
  }

  // Only what changed is replaced: a button kept as it was keeps a click pressed on it, and the keyboard's focus.
  function patch(parent, nodes) {
    nodes.forEach((node, i) => {
      const old = parent.childNodes[i];
      if (!old) parent.append(node);
      else if (old.isEqualNode(node)) return;
      // Add is only turned off and on again, never replaced.
      else if (node.dataset?.testid === 'attachments-add' && old.dataset?.testid === 'attachments-add') {
        old.disabled = node.disabled;
        old.title = node.title;
      }
      else if (old.nodeName === node.nodeName && old.className === node.className && ['att-head', 'att-list'].includes(node.className)) patch(old, [...node.childNodes]);
      else old.replaceWith(node);
    });
    while (parent.childNodes.length > nodes.length) parent.lastChild.remove();
  }

  function fileRow(name, meta, extra = {}) {
    return h('li', { class: `att-item${extra.cls ? ` ${extra.cls}` : ''}`, 'data-testid': extra.testId || 'attachment', 'data-id': extra.id || null },
      h('span', { class: 'att-icon' }, icon(kindIcon(name), { size: 16 })),
      h('span', { class: 'att-main' }, extra.title || h('span', { class: 'att-name' }, shownName(name)), meta ? h('span', { class: 'att-meta' }, meta) : null, extra.note || null),
      extra.state || null, extra.actions || null);
  }

  // An attachment of Talentia's list: its name opens it (in a new tab when the browser can show it, else as a download),
  // the download button saves it. While it is fetched, its row says so (one spinner): the buttons only wait.
  function heldRow(a) {
    const viewable = !!viewTypeOf(a.name);
    const name = shownName(a.name);
    const mine = fetching?.id === a.id;
    const off = !!fetching || busy;
    const meta = [fileSize(a.size, lang), a.createdBy, a.createdAt ? displayDateTime(a.createdAt, lang) : ''].filter(Boolean).join(' · ');
    // The row carries its file's ID: a new read of the list keeps it, with its buttons, for that file only.
    const title = h('button', {
      type: 'button', class: 'att-name att-open', 'data-testid': 'attachment-open', disabled: off, 'aria-busy': mine && fetching.how === 'open' ? 'true' : null,
      title: t(viewable ? 'att.openTip' : 'att.saveTip', { name }), onclick: () => fetchFile(a, viewable ? 'open' : 'save'),
    }, name, viewable ? icon('external', { size: 12, cls: 'att-ext' }) : null);
    const saveBtn = h('button', {
      type: 'button', class: 'btn sm ghost att-save', 'data-testid': 'attachment-save', disabled: off, 'aria-busy': mine && fetching.how === 'save' ? 'true' : null,
      'aria-label': t('att.saveTip', { name }), title: t('att.save'), onclick: () => fetchFile(a, 'save'),
    }, icon('download', { size: 15 }));
    const state = mine ? h('span', { class: 'att-state muted', 'data-state': 'fetching' }, h('span', { class: 'spinner sm', 'aria-hidden': 'true' }), t('att.fetching'))
      : fresh.has(a.id) ? (unsure.has(a.id)
        ? h('span', { class: 'att-state warn', 'data-state': 'kept-unsure', title: t('att.keptUnsureTitle') }, icon('info', { size: 14 }), t('att.keptUnsure'))
        : h('span', { class: 'att-state ok', 'data-state': 'kept', title: t('att.keptTitle') }, icon('check', { size: 14 }), t('att.kept')))
        : null;
    return fileRow(a.name, meta, { id: a.id, cls: fresh.has(a.id) ? 'new' : '', title, state, actions: saveBtn });
  }

  // Fetches an attachment from Talentia (reads only), then shows or saves it; what went wrong is said.
  async function fetchFile(a, how) {
    if (fetching || busy || disposed) return;
    let done;
    fetching = { id: a.id, how, done: new Promise((resolve) => { done = resolve; }) };
    render();
    say(t('att.fetching'));
    try {
      // The list being read again ends first.
      while (reading) await reading;
      if (disposed) return;
      const listed = items.find((x) => x.id === a.id);
      if (!listed) {
        const text = t('att.gone', { name: shownName(a.name) });
        toast(text, 'bad', 10000);
        say(text);
        return;
      }
      const file = await ctx.service.downloadAttachment(order, listed);
      if (disposed) return;
      if (how === 'open') await showInTab(file.blob, a.name);
      else await saveAs(file.blob, a.name);
      say(how === 'open' ? t('att.opened', { name: shownName(a.name) }) : t('att.saved', { name: savedName(a.name) }));
    } catch (err) {
      const text = t('att.fetchFailed', { name: shownName(a.name), error: summaryOf(err) });
      toast(text, 'bad', 10000);
      say(text);
    } finally {
      fetching = null;
      done();
      render();
    }
  }

  // Files sent one at a time, then checked together: the spinner goes to the first file Talentia is working on, the
  // others waiting with it show a clock.
  function batchRow(p) {
    const [mark, label, tone] = STATES[p.state] || STATES.waiting;
    const first = batch.find((x) => (STATES[x.state] || STATES.waiting)[0] === 'spinner') === p;
    const glyph = mark === 'spinner' ? (first ? h('span', { class: 'spinner sm', 'aria-hidden': 'true' }) : icon('clock', { size: 14 })) : mark ? icon(mark, { size: 14 }) : null;
    const why = whyText(p, order);
    const again = p.state === 'recent' && p.file instanceof Blob
      ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'attachment-send-again', disabled: busy || waiting, onclick: () => add([p.file], { resend: true }) }, t('att.sendAgain'))
      : null;
    return fileRow(p.file.name, fileSize(p.file.size, lang), {
      cls: `pending ${p.state}`, testId: 'attachment-sent',
      note: why ? h('span', { class: `att-why${p.state === 'skipped' ? ' bad' : ['duplicate', 'twice', 'recent'].includes(p.state) ? ' muted' : ''}`, 'data-testid': 'attachment-why' }, why, again ? ' ' : null, again) : null,
      state: h('span', { class: `att-state ${tone}`, 'data-state': p.state }, glyph, t(label)),
    });
  }

  function render() {
    if (disposed) return;
    if (phase === 'loading' || phase === 'waiting' || closed()) el.setAttribute('aria-busy', 'true');
    else el.removeAttribute('aria-busy');
    const parts = [];
    if (phase === 'loading' || phase === 'waiting') {
      // Still while the PO's lines are read (their placeholder shows that wait), then a spinner for the list itself.
      parts.push(h('div', { class: 'att-loading', 'data-testid': 'attachments-loading' }, phase === 'waiting' ? icon('clock', { size: 16 }) : h('span', { class: 'spinner' }), t('att.loading')));
      if (known?.length) {
        parts.push(h('p', { class: 'muted att-cached-note' }, t('att.cached')),
          h('ul', { class: 'att-list stale', 'data-testid': 'attachments-cached' }, ...known.map((a) => h('li', { class: 'att-item' }, icon('paperclip', { size: 14 }), h('span', null, shownName(a.name))))));
      }
    } else if (phase === 'unavailable') {
      parts.push(h('p', { class: 'muted', 'data-testid': 'attachments-unavailable' }, t('att.unavailable')));
    } else if (phase === 'error') {
      parts.push(h('div', { class: 'banner warn', 'data-testid': 'attachments-error' }, icon('alert'), h('div', { class: 'grow' }, h('div', null, summaryOf(failure)), detailsOf(failure)),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'attachments-retry', onclick: () => load() }, icon('refresh', { size: 14 }), t('s.retry'))));
    } else {
      const held = !busy && unsettled();
      const off = closed() || held;
      const addBtn = h('button', {
        type: 'button', class: 'btn sm', 'data-testid': 'attachments-add', disabled: off, title: held ? t('att.checkFirst') : null, onclick: choose,
      }, icon('paperclip', { size: 14 }), t('att.add'));
      parts.push(h('div', { class: 'att-head' }, h('span', { class: 'muted' }, reading ? h('span', { class: 'spinner sm', 'aria-hidden': 'true' }) : null,
        items.length ? tn('att.count', items.length) : t('att.none')), addBtn));
      if (items.length) {
        parts.push(h('ul', { class: 'att-list', 'data-testid': 'attachments-list' }, ...items.map(heldRow)));
      }
      if (held) {
        parts.push(h('div', { class: 'banner warn', 'data-testid': 'attachments-stopped' }, icon('alert'),
          h('div', { class: 'grow' }, h('div', null, stopped ? t('att.stopped', { error: summaryOf(stopped) }) : t('att.unsettled')), stopped ? detailsOf(stopped) : null),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'attachments-check-again', onclick: () => load() }, icon('refresh', { size: 14 }), t('att.checkAgain'))));
      }
      if (batch.length) {
        parts.push(h('ul', { class: 'att-list sent', 'data-testid': 'attachments-sent', 'aria-label': t(busy ? 'att.sentTitle' : 'att.leftTitle') }, ...batch.map(batchRow)));
      }
      const drop = h('div', { class: `att-drop${off ? ' busy' : ''}`, 'data-testid': 'attachments-drop' },
        icon('upload', { size: 18 }),
        h('span', null, t('att.drop'), ' ', h('button', { type: 'button', class: 'link-btn', disabled: off, onclick: choose }, t('att.choose'))),
        h('span', { class: 'att-hint' }, held ? t('att.checkFirst') : t('att.hint')));
      for (const type of ['dragenter', 'dragover']) {
        drop.addEventListener(type, (e) => {
          if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
          e.preventDefault();
          if (!closed() && !unsettled()) drop.classList.add('over');
        });
      }
      drop.addEventListener('dragleave', (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('over'); });
      drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        if (!closed()) add([...(e.dataTransfer?.files || [])]);
      });
      parts.push(drop);
    }
    patch(el, [...parts, input, status]);
  }

  // What a batch (or a check, for the files it checked: `of`) came to, in a message and for screen readers.
  function report({ added = 0, lead = null, of = batch } = {}) {
    const n = (state) => of.filter((p) => p.state === state).length;
    const text = [
      lead,
      added ? tn('att.added', added, { po: order.number }) : null,
      n('refused') ? tn('att.leftOut', n('refused')) : null,
      n('missing') ? tn('att.missingN', n('missing')) : null,
      n('duplicate') ? tn('att.already', n('duplicate')) : null,
      n('twice') ? tn('att.twiceN', n('twice')) : null,
      n('recent') ? tn('att.recentN', n('recent')) : null,
      n('unconfirmed') ? tn('att.uncheckedN', n('unconfirmed')) : null,
      n('skipped') ? tn('att.notSentN', n('skipped')) : null,
    ].filter(Boolean).join(' ');
    if (!text) return;
    const bad = lead || n('refused') + n('missing') + n('unconfirmed') + n('skipped') > 0;
    toast(text, bad ? 'bad' : 'ok', bad ? 12000 : 5000);
    say(text);
  }

  async function readStored() {
    const all = await store.get(store.KEYS.attachmentChecks, {});
    const now = Date.now();
    return (Array.isArray(all?.[key]) ? all[key] : []).filter((e) => e && typeof e === 'object' && fresher(e, now));
  }

  // Files sent before whose outcome is not known (another dialog, another tab, before a reload), added to this one's.
  async function mergeStored() {
    let stored = [];
    try {
      stored = await readStored();
    } catch {
      // only what this dialog knows
    }
    const before = batch.length;
    for (const e of stored) if (!NOT_LISTED.includes(e.state) && !batch.some((p) => p.id === e.id)) batch.push(rowOf(e));
    return batch.length > before;
  }

  // Files sent and not listed yet, checked against Talentia's list just read: those it lists now are added (even late);
  // those whose outcome was not known are settled; those not listed stay recorded (hidden).
  async function settleStored() {
    let rows = [];
    try {
      rows = (await readStored()).map((e) => batch.find((p) => p.id === e.id) || rowOf(e));
    } catch {
      return;
    }
    if (!rows.length) return;
    const was = new Map(rows.map((p) => [p.id, p.state]));
    settleUploads(rows, items, { claimed: fresh, recheckMs: ctx.service.attachmentRecheckMs, late: true });
    try {
      await journal.settled(rows);
    } catch {
      // settled again at the next read
    }
    const kept = rows.filter((p) => p.state === 'kept');
    for (const p of kept) {
      fresh.add(p.kept.id);
      if (p.ambiguous) unsure.add(p.kept.id);
    }
    if (kept.length) order.hasAttachments = true;
    const shown = new Set(batch.map((p) => p.id));
    batch = [...batch.filter((p) => p.state !== 'kept'), ...rows.filter((p) => p.state === 'unconfirmed' && !shown.has(p.id))];
    if (!unsettled()) stopped = null;
    report({ added: kept.length, of: rows.filter((p) => p.state !== was.get(p.id)) });
  }

  // A list already shown stays, with its buttons, while it is read again.
  async function load(viewed = null) {
    if (reading || busy || disposed) return;
    let done;
    reading = new Promise((resolve) => { done = resolve; });
    if (phase !== 'ready') phase = 'loading';
    render();
    try {
      const opened = await ctx.service.openAttachments(order, { session: viewed });
      if (disposed) return;
      phase = opened.available ? 'ready' : 'unavailable';
      items = opened.items || [];
      if (opened.available) await settleStored();
    } catch (err) {
      failure = err;
      phase = 'error';
    } finally {
      reading = false;
      done();
    }
    render();
    if (!disposed) onLoaded();
    // The files chosen before the PO existed: sent now, or said not sent when Talentia offers no attachments for it.
    if (queued && !disposed) {
      const files = queued;
      queued = null;
      if (phase === 'ready') await add(files, { confirmed: true });
      else notSent(files);
      releaseQueued?.();
    }
  }

  // Files the user chose that are not sent, named; `lead`: why, said first.
  const notSent = (files, { key = 'att.queuedNotSent', lead = null } = {}) => {
    const text = [lead, tn(key, files.length, { po: order.number, names: files.map((f) => shownName(f.name)).join(', ') })].filter(Boolean).join(' ');
    toast(text, 'bad', 12000);
    say(text);
  };

  // One batch at a time; each file is sent, then looked for in Talentia's list. `resend`: the user's word to send again
  // files sent before that Talentia has not listed. `confirmed`: the user already agreed to share these files.
  // Files that cannot go are named as not sent, never dropped unsaid; nothing is sent again by itself.
  async function add(files, { resend = false, confirmed = resend } = {}) {
    if (!files.length) return;
    const refused = () => {
      const held = unsettled();
      if (!held && !busy && !waiting && !disposed && phase === 'ready') return false;
      notSent(files, { key: 'att.notAdded', lead: held ? t('att.checkFirst') : null });
      return true;
    };
    if (refused()) return;
    // Talentia shows an attachment to everyone who can open the PO, and PO Boost cannot take it back: said first (1.64.1).
    if (!confirmed) {
      if (await confirmShare(files)) await add(files, { resend, confirmed: true });
      return;
    }
    // A file being fetched from Talentia, or the list being read again, ends first: the files chosen meanwhile are then
    // sent (1.93.1).
    let release = null;
    if (fetching || reading) {
      waiting = true;
      release = reserve();
      render();
      while (fetching || reading) await (reading || fetching.done);
      waiting = false;
      if (refused()) {
        release();
        render();
        return;
      }
    }
    busy = true;
    // Files another tab sent meanwhile and could not confirm come first.
    const others = await mergeStored();
    if (others || disposed) {
      busy = false;
      release?.();
      render();
      notSent(files, { key: 'att.notAdded', lead: others ? t('att.checkFirst') : null });
      return;
    }
    ctx.attaching = (ctx.attaching || 0) + 1;
    onBusy(true);
    release?.();
    stopped = null;
    fresh = new Set();
    unsure = new Set();
    batch = files.map((file) => ({ file, state: 'waiting' }));
    render();
    say(t('att.sendingN', { n: files.length }));
    try {
      const out = await ctx.service.addAttachments(order, files, {
        journal, resend,
        onFile: (i, state) => {
          batch[i].state = state;
          render();
        },
      });
      items = out.items;
      stopped = out.stopped;
      const credited = [...out.results, ...(out.earlier || [])].filter((r) => r.kept);
      fresh = new Set(credited.map((r) => r.kept.id));
      unsure = new Set(credited.filter((r) => r.ambiguous).map((r) => r.kept.id));
      if (fresh.size) order.hasAttachments = true;
      batch = out.results.filter((r) => r.state !== 'kept');
      report({ added: fresh.size, lead: stopped ? `${t('att.stopped', { error: summaryOf(stopped) })}.` : null });
    } catch (err) {
      // Nothing was sent. Files sent before and still not confirmed come first: they are shown, to be checked again.
      if (err?.pending) {
        batch = [];
        await mergeStored();
        notSent(files, { key: 'att.notAdded', lead: t('att.checkFirst') });
      } else {
        batch = batch.map((p) => ({ ...p, state: 'skipped', error: err }));
        const text = t('att.notSentWhy', { error: reasonOf(err, order) });
        toast(text, 'bad', 10000);
        say(text);
      }
    } finally {
      busy = false;
      ctx.attaching -= 1;
      onBusy(holds > 0);
      render();
    }
  }

  function confirmShare(files) {
    return confirmDialog({
      title: tn('att.shareTitle', files.length, { po: order.number }),
      text: h('span', null, tn('att.shareText', files.length, { po: order.number }),
        h('ul', { class: 'rb-confirm', 'data-testid': 'attachments-confirm-list' }, ...files.map((f) => h('li', null, h('b', null, shownName(f.name)), ` · ${fileSize(f.size, lang)}`)))),
      confirmLabel: t('att.shareConfirm'),
    });
  }

  if (queued) releaseQueued = reserve();
  render();
  Promise.resolve(session).then((s) => {
    if (s !== false) return load(s || null);
    phase = 'unavailable';
    render();
    if (queued) {
      notSent(queued);
      queued = null;
      releaseQueued?.();
    }
    return onLoaded();
  }, () => load());
  return {
    el,
    get busy() { return busy || holds > 0; },
    get loading() { return phase === 'waiting' || phase === 'loading'; },
    // How many files Talentia lists for the PO, once read (null before, or when it could not tell).
    get count() { return ['waiting', 'loading', 'error', 'unavailable'].includes(phase) ? null : items.length; },
    // Talentia's list read again (1.83, the page's Refresh), in `session` when one is open on the PO; not while files are
    // being sent, one is being fetched or it is being read.
    reload: (session = null) => (fetching ? Promise.resolve() : load(session || null)),
    dispose() {
      disposed = true;
      if (queued) {
        notSent(queued);
        queued = null;
        releaseQueued?.();
      }
    },
  };
}
