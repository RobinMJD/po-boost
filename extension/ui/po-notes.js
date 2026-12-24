// A PO's note on its page (1.55, lib/po-notes.js): the user's own follow-up, one text written, edited, cleared and saved
// here, in this browser only. Text being edited is kept while this tab is open: a page closed by mistake loses nothing,
// and the PO's page shows it again, said not saved yet. Beside the PO's shared notes (1.62, ui/shared-notes.js), each
// said for whom, so nothing is shared by mistake nor thought shared when it is not (notesPanel).
import { h, icon } from './dom.js';
import { confirmDialog, toast, busyClick } from './components.js';
import { t, errorText } from '../lib/i18n.js';
import { noteOf, noteKey, cleanNote, noteTip, MAX_NOTE } from '../lib/po-notes.js';
import { whenText } from './lifecycle.js';
import { sharedNotes } from './shared-notes.js';

const drafts = new Map();

// The notes typed and not saved yet in this tab: asked before PO Boost reloads (ui/update-prompt.js).
export const unsavedNotes = (ctx) => [...drafts]
  .filter(([key, text]) => cleanNote(text) !== (ctx.poNotes?.[key]?.text || ''))
  .map(([key]) => ({ kind: 'note', po: key.split('|')[1] }));

// `order`: { company, number } at least.
export function poNotes(ctx, order, { onCount = null } = {}) {
  const key = noteKey(order);
  const el = h('section', { class: 'notes-col personal pn', 'data-testid': 'po-notes', 'aria-labelledby': `pn-title-${key.replace(/[^A-Za-z0-9_-]/g, '-')}` });
  const head = () => h('div', { class: 'notes-head' },
    h('span', { class: 'notes-icon', 'aria-hidden': 'true' }, icon('lock', { size: 16 })),
    h('div', { class: 'grow' },
      h('h5', { id: el.getAttribute('aria-labelledby') }, t('pn.mine')),
      h('div', { class: 'notes-who' }, t('pn.who'))),
    h('span', { class: 'notes-badge personal', 'data-testid': 'po-note-badge' }, icon('lock', { size: 12 }), t('pn.badge')));
  const fill = (...parts) => {
    el.replaceChildren(head(), ...parts);
    onCount?.(saved() ? 1 : 0);
  };
  let editing = drafts.has(key);
  const saved = () => noteOf(ctx.poNotes, order);
  const help = () => h('p', { class: 'help pn-help' }, t('pn.help'));

  async function save(text) {
    const next = cleanNote(text);
    try {
      await ctx.setPoNote(order, next);
    } catch (err) {
      toast(t('pn.notSaved', { error: errorText(err) }), 'bad', 9000);
      return;
    }
    drafts.delete(key);
    editing = false;
    render();
    toast(t(next ? 'pn.savedToast' : 'pn.clearedToast', { po: order.number }));
  }

  function view() {
    const note = saved();
    const edit = h('button', { type: 'button', class: 'btn sm', 'data-testid': note ? 'po-note-edit' : 'po-note-add', onclick: () => { editing = true; render(); } },
      icon(note ? 'edit' : 'plus', { size: 14 }), t(note ? 'pn.edit' : 'pn.add'));
    const clear = note ? h('button', {
      type: 'button', class: 'btn sm ghost pn-clear', 'data-testid': 'po-note-clear',
      onclick: busyClick(async () => {
        const ok = await confirmDialog({ title: t('pn.clearTitle', { po: order.number }), text: t('pn.clearText'), confirmLabel: t('pn.clear'), cancelLabel: t('rh.keep'), danger: true });
        if (ok) await save('');
      }, { quiet: true }),
    }, icon('trash', { size: 14 }), t('pn.clear')) : null;
    fill(
      note ? h('div', { class: 'pn-text', 'data-testid': 'po-note-text' }, note.text) : h('p', { class: 'muted pn-empty', 'data-testid': 'po-note-empty' }, t('pn.empty')),
      h('div', { class: 'pn-foot' },
        note ? h('span', { class: 'muted pn-when', 'data-testid': 'po-note-when' }, t('pn.saved', { when: whenText({ ts: note.at, time: true }) })) : h('span'),
        h('span', { class: 'pn-actions' }, clear, edit)),
      help());
  }

  function edit() {
    const note = saved();
    const restored = drafts.has(key) && drafts.get(key) !== (note?.text || '');
    const area = h('textarea', {
      class: 'input pn-area', rows: '6', maxlength: String(MAX_NOTE), 'data-testid': 'po-note-input', 'aria-label': t('pn.label', { po: order.number }),
      placeholder: t('pn.placeholder'),
    });
    area.value = drafts.has(key) ? drafts.get(key) : note?.text || '';
    const count = h('span', { class: 'muted pn-count', 'data-testid': 'po-note-count' });
    const counted = () => { count.textContent = area.value.length > MAX_NOTE * 0.8 ? t('pn.count', { n: area.value.length, max: MAX_NOTE }) : ''; };
    area.addEventListener('input', () => {
      drafts.set(key, area.value);
      counted();
    });
    // Ctrl+Enter (⌘+Enter) saves.
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.repeat) {
        e.preventDefault();
        save(area.value);
      }
    });
    const saveBtn = h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'po-note-save', title: t('pn.saveTip'), onclick: busyClick(() => save(area.value), { quiet: true }) },
      icon('save', { size: 14 }), t('g.save'));
    const cancel = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-note-cancel', onclick: () => { drafts.delete(key); editing = false; render(); } }, t('g.cancel'));
    counted();
    // replaceChildren() writes a null out as text: only what is there.
    fill(...[
      restored ? h('p', { class: 'pn-draft', 'data-testid': 'po-note-draft' }, icon('info', { size: 14 }), t('pn.draft')) : null,
      area,
      h('div', { class: 'pn-foot' }, count, h('span', { class: 'pn-actions' }, cancel, saveBtn)),
      help()].filter(Boolean));
    setTimeout(() => area.focus(), 0);
  }

  function render() {
    if (editing) edit();
    else view();
  }

  // Saved in another tab: shown here too, unless it is being edited here.
  const onChange = () => { if (!editing) render(); };
  ctx.noteEvents?.addEventListener('change', onChange);
  render();
  return { el, dispose: () => ctx.noteEvents?.removeEventListener('change', onChange) };
}

// A PO's notes, side by side: the user's own (this browser) and, for a PO Talentia lists, its shared notes (Talentia's
// texts). `listed`: the PO is in Talentia's lists; `shareable`: its receipts list holds it (texts are offered there).
// `onCount({ mine, shared })`: what each holds (shared: null while not known).
export function notesPanel(ctx, order, { listed = false, shareable = false, onCount = null } = {}) {
  const counts = { mine: 0, shared: null };
  const tell = () => onCount?.({ ...counts });
  const mine = poNotes(ctx, order, { onCount: (n) => { counts.mine = n; tell(); } });
  const shared = listed ? sharedNotes(ctx, order, { available: shareable, onCount: (n) => { counts.shared = n; tell(); } }) : null;
  const el = h('div', { class: `notes-grid${shared ? '' : ' one'}`, 'data-testid': 'po-notes-panel' }, mine.el, shared?.el || null);
  // reload (1.83, the page's Refresh): its shared notes read again from Talentia (the user's own are this browser's).
  return { el, reload: () => shared?.reload() || Promise.resolve(), dispose: () => { mine.dispose(); shared?.dispose(); } };
}

// A PO with a note, in the lists: a small mark showing the note on hover, as written.
export function noteFlag(ctx, order) {
  const note = noteOf(ctx?.poNotes, order);
  if (!note) return null;
  const { text, cut } = noteTip(note.text);
  return h('span', {
    class: 'pn-flag', role: 'img', 'data-testid': 'po-note-flag', 'aria-label': `${t('pn.flag')}: ${text}`,
    'data-tip': text, 'data-tip-kind': 'note', 'data-tip-title': t('pn.tipTitle', { when: whenText({ ts: note.at, time: true }) }),
    ...(cut ? { 'data-tip-foot': t('pn.tipMore') } : {}),
  }, icon('fileText', { size: 13 }));
}
