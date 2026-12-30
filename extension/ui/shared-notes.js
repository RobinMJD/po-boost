// A PO's shared notes on its page (1.62, lib/shared-notes.js): Talentia's texts of the PO, which everyone who opens it in
// Talentia (or in PO Boost) reads. Listed newest first; added, changed and deleted here through Talentia's own form, one
// at a time, each said shared before it is sent. Unlike the user's own note (ui/po-notes.js), never kept in this browser
// beyond the page: Talentia holds them. Text being written is kept while this tab is open.
import { h, icon } from './dom.js';
import { confirmDialog, toast, busyClick, dataWait } from './components.js';
import { t, tn, errorText, getLanguage } from '../lib/i18n.js';
import { displayDate } from '../lib/format.js';
import { MAX_TITLE, MAX_TEXT, checkSharedNote, sentLength } from '../lib/shared-notes.js';
import { whenText } from './lifecycle.js';
import { orderKey, poKey } from '../lib/po-key.js';
import { technicalKind, technicalShown, TECHNICAL_SETTING } from '../lib/po-links.js';

// The notes last read per PO, shown at once when its page opens again (read again behind).
const known = new Map();
// What is being written, per PO and note ('new' for a new one), while this tab is open.
const drafts = new Map();

// The shared notes typed and not saved yet in this tab (ui/update-prompt.js).
export const unsavedSharedNotes = () => [...drafts]
  .filter(([draftKey, { title, text }]) => {
    const [key, id] = draftKey.split('#');
    const note = (known.get(key) || []).find((n) => String(n.id) === id);
    return title !== (note?.title || '') || text !== (note?.text || '');
  })
  .map(([draftKey]) => ({ kind: 'shared', po: draftKey.split('#')[0].split('|')[1] }));

// `order`: a PO Talentia lists. `available`: false for a PO Talentia's receipts list does not hold (in approval): said,
// nothing read. `onCount(n)`: how many notes it has, once known (null while not).
export function sharedNotes(ctx, order, { available = true, onCount = null } = {}) {
  const lang = getLanguage();
  const key = orderKey(order);
  const el = h('section', { class: 'notes-col shared', 'data-testid': 'po-shared-notes', 'aria-labelledby': `sn-title-${order.id}` });
  let state = !available ? 'unavailable' : known.has(key) ? 'ready' : 'loading';
  let notes = known.get(key) || [];
  let failure = null;
  let reading = false;
  let busy = false;
  let deletingId = null;
  let editing = null;
  let disposed = false;
  // The editor open, kept as it is while the list is drawn again around it (what is typed, the focus).
  let open = { for: null, el: null };
  // While drawing around an editor already on the page: what stands for it in the new list.
  let place = null;
  const editorOf = (note) => {
    const id = note ? note.id : 'new';
    if (open.for !== id || !open.el) open = { for: id, el: editor(note) };
    return place && open.el === place.editor ? place.mark : open.el;
  };

  // PO Boost's own texts (its owner's, its linked POs', 1.70) are technical: shown only when the user asks (one choice
  // for every PO, kept in the settings), said apart then; their owner and links show in their own places anyway.
  const showTechnical = () => technicalShown(ctx.settings);
  const shownNotes = () => (showTechnical() ? notes : notes.filter((n) => !technicalKind(n)));
  const count = () => onCount?.(state === 'ready' ? shownNotes().length : null);

  // A read behind never draws the list again around an editor open: taken out of the page or moved between the press and
  // the release of its Save, it would get no click, and lose the focus. What was read shows once it is closed.
  const drawRead = () => {
    if (editing == null) render();
    else if (!disposed) {
      if (!reading) el.querySelector('[data-testid="po-shared-wait"]')?.remove();
      count();
    }
  };

  async function load() {
    if (!available || disposed) return;
    reading = true;
    drawRead();
    try {
      const read = await ctx.service.sharedNotes(order);
      if (disposed) return;
      if (!read.available) {
        state = 'unavailable';
      } else {
        notes = read.notes;
        known.set(key, notes);
        state = 'ready';
        // Its owner texts (1.66, lib/owner.js): the PO's owner follows them; each one said verified or not once checked.
        ctx.ownership?.read(order, notes).catch(() => {});
      }
      failure = null;
    } catch (err) {
      if (disposed) return;
      failure = err;
      if (state !== 'ready') state = 'error';
    } finally {
      reading = false;
    }
    drawRead();
  }

  // What Talentia keeps now, after a write (or a refusal that read it).
  const take = (list) => {
    if (!Array.isArray(list)) return;
    notes = list;
    known.set(key, notes);
    state = 'ready';
    ctx.ownership?.read(order, notes).catch(() => {});
  };
  // An owner text (1.66): verified, it is changed from the PO's owner (above its tabs), not here; not verified (its
  // signature does not match: edited outside PO Boost?), it is a note like any other, said so.
  // A links text PO Boost wrote (1.70): changed from the Linked POs tab, not here.
  const linksVerified = (note) => {
    const rec = ctx.links?.cache?.[poKey(order.company || ctx.service.company, order.number)]?.record;
    return !!rec?.verified && rec.noteId === note.id;
  };
  const ownerTextOf = (note) => ctx.ownership?.lastRead(order)?.texts.find((x) => x.note.id === note.id) || null;
  const onOwnerNotes = (e) => {
    if (disposed || e.detail?.key !== key) return;
    if (e.type === 'notes') take(e.detail.notes);
    if (editing == null) render();
  };
  ctx.ownerEvents?.addEventListener('notes', onOwnerNotes);
  ctx.ownerEvents?.addEventListener('read', onOwnerNotes);
  // A links text written (1.70): the list follows; the technical notes shown or hidden on another PO's page: here too.
  ctx.linkEvents?.addEventListener('notes', onOwnerNotes);
  const onTechnical = () => { if (!disposed && editing == null) render(); };
  ctx.noteEvents?.addEventListener('technical', onTechnical);

  const head = () => h('div', { class: 'notes-head' },
    h('span', { class: 'notes-icon', 'aria-hidden': 'true' }, icon('users', { size: 16 })),
    h('div', { class: 'grow' },
      h('h5', { id: `sn-title-${order.id}` }, t('sn.title')),
      h('div', { class: 'notes-who' }, t('sn.who'))),
    h('span', { class: 'notes-badge shared', 'data-testid': 'po-shared-badge' }, icon('globe', { size: 12 }), t('sn.badge')));

  function noteItem(note) {
    const dates = [
      note.from ? t('sn.from', { date: displayDate(note.from, lang) }) : null,
      note.until ? t('sn.until', { date: displayDate(note.until, lang) }) : null,
      note.modifiedAt ? t('sn.changed', { when: whenText({ ts: note.modifiedAt, time: true }) }) : null,
    ].filter(Boolean).join(' · ');
    const edit = h('button', {
      // Shown in part (1.67.0: Talentia lists its first line only, and its form could not be read): never edited from that.
      type: 'button', class: 'btn sm ghost', 'data-testid': 'po-shared-edit', disabled: busy || note.cut, 'aria-label': t('sn.editLabel', { title: note.title }),
      title: note.cut ? t('sn.partialTip') : null,
      onclick: () => { editing = note.id; render(); },
    }, icon('edit', { size: 14 }), t('sn.edit'));
    // Being deleted (a few seconds in Talentia): its button spins and says so.
    const deleting = deletingId === note.id;
    const remove = h('button', {
      type: 'button', class: `btn sm ghost danger${deleting ? ' busy' : ''}`, 'data-testid': 'po-shared-delete', disabled: busy, 'aria-busy': deleting ? 'true' : null,
      'aria-label': deleting ? t('sn.deleting') : t('sn.deleteLabel', { title: note.title }),
      onclick: busyClick(() => removeNote(note), { quiet: true }),
    }, icon('trash', { size: 14 }), t(deleting ? 'sn.deleting' : 'sn.delete'));
    const ownerText = ownerTextOf(note);
    const kind = technicalKind(note);
    const techMark = kind ? h('span', { class: 'sn-tech', 'data-testid': 'po-shared-technical', 'data-kind': kind }, icon('sliders', { size: 12 }), t(`sn.technical.${kind}`)) : null;
    const ownerMark = ownerText ? h('span', {
      class: `sn-owner${ownerText.verified ? ' verified' : ''}`, 'data-testid': 'po-shared-owner', 'data-verified': String(ownerText.verified),
      'data-tip': t(ownerText.verified ? 'sn.ownerVerifiedTip' : 'sn.ownerUnverifiedTip'),
    }, icon(ownerText.verified ? 'shield' : 'alert', { size: 12 }), t(ownerText.verified ? 'sn.ownerVerified' : 'sn.ownerUnverified')) : null;
    return h('li', { class: `sn-note${deleting ? ' deleting' : ''}${kind ? ' technical' : ''}`, 'data-testid': 'po-shared-note', 'data-id': note.id, 'data-technical': kind || null },
      h('div', { class: 'sn-note-head' }, h('b', { class: 'sn-note-title', 'data-testid': 'po-shared-title-text' }, note.title),
        h('span', { class: 'sn-note-actions' }, ...(ownerText?.verified || linksVerified(note) ? [] : [edit, remove]))),
      techMark, ownerMark,
      h('div', { class: 'sn-note-text', 'data-testid': 'po-shared-text' }, note.text),
      note.cut ? h('div', { class: 'sn-note-meta muted', 'data-testid': 'po-shared-partial' }, t('sn.partial')) : null,
      dates ? h('div', { class: 'sn-note-meta muted' }, dates) : null);
  }

  function editor(note) {
    const draftKey = `${key}#${note ? note.id : 'new'}`;
    const draft = drafts.get(draftKey);
    const titleIn = h('input', {
      type: 'text', class: 'input', id: `sn-t-${order.id}`, maxlength: String(MAX_TITLE), 'data-testid': 'po-shared-title', autocomplete: 'off',
      placeholder: t('sn.titlePlaceholder'),
    });
    const area = h('textarea', {
      class: 'input pn-area', id: `sn-x-${order.id}`, rows: '5', maxlength: String(MAX_TEXT), 'data-testid': 'po-shared-input', placeholder: t('sn.placeholder'),
    });
    titleIn.value = draft ? draft.title : note?.title || '';
    area.value = draft ? draft.text : note?.text || '';
    const counter = h('span', { class: 'muted pn-count', 'data-testid': 'po-shared-count' });
    const problem = h('div', { class: 'pace-error', role: 'alert', 'data-testid': 'po-shared-problem', hidden: true });
    const keep = () => {
      drafts.set(draftKey, { title: titleIn.value, text: area.value });
      // Counted as Talentia counts it: a line break, two characters.
      const n = sentLength(area.value);
      counter.textContent = n > MAX_TEXT * 0.8 ? t('pn.count', { n, max: MAX_TEXT }) : '';
      problem.hidden = true;
    };
    titleIn.addEventListener('input', keep);
    area.addEventListener('input', keep);
    const save = async () => {
      // One write at a time: the note list's delete keeps its turn (1.100.1).
      if (busy) return;
      const checked = checkSharedNote({ title: titleIn.value, text: area.value });
      if (checked.problem) {
        problem.textContent = t(`err.note.${checked.problem}`);
        problem.hidden = false;
        (checked.problem.startsWith('title') ? titleIn : area).focus();
        return;
      }
      // A few seconds in Talentia: the button spins and says so, nothing else changes the note meanwhile.
      saveBtn.lastChild.textContent = t(note ? 'sn.savingChanged' : 'sn.sharing');
      titleIn.readOnly = true;
      area.readOnly = true;
      for (const b of el.querySelectorAll('button')) if (b !== saveBtn) b.disabled = true;
      await saveNote(note, checked, draftKey);
    };
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.repeat) {
        e.preventDefault();
        saveBtn.click();
      }
    };
    titleIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        area.focus();
      } else onKey(e);
    });
    area.addEventListener('keydown', onKey);
    const saveBtn = h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'po-shared-save', title: t('pn.saveTip'), onclick: busyClick(save) },
      icon('users', { size: 14 }), t(note ? 'sn.saveChanged' : 'sn.share'));
    const cancel = h('button', {
      type: 'button', class: 'btn sm', 'data-testid': 'po-shared-cancel',
      onclick: () => { drafts.delete(draftKey); editing = null; render(); },
    }, t('g.cancel'));
    keep();
    if (!draft) drafts.delete(draftKey);
    setTimeout(() => (note ? area : titleIn).focus(), 0);
    return h('div', { class: 'sn-edit', 'data-testid': 'po-shared-editor', 'data-escape': 'own', onkeydown: (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (!busy) cancel.click();
    } },
    h('p', { class: 'sn-warn', 'data-testid': 'po-shared-warning' }, icon('users', { size: 14 }), h('span', null, t('sn.warning', { po: order.number }))),
    h('div', { class: 'field' }, h('label', { for: titleIn.id }, t('sn.titleLabel')), titleIn),
    h('div', { class: 'field' }, h('label', { for: area.id }, t('sn.textLabel')), area),
    problem,
    h('div', { class: 'pn-foot' }, counter, h('span', { class: 'pn-actions' }, cancel, saveBtn)));
  }

  async function saveNote(note, checked, draftKey) {
    busy = true;
    try {
      const out = await ctx.service.saveSharedNote(order, { note, ...checked });
      take(out.notes);
      drafts.delete(draftKey);
      editing = null;
      toast(t(out.unchanged ? 'sn.unchanged' : note ? 'sn.changedToast' : 'sn.sharedToast', { po: order.number }), out.unchanged ? 'info' : 'ok');
    } catch (err) {
      take(err?.notes);
      // Changed or deleted meanwhile, or Talentia's answer lost: what Talentia has now is shown (the text written kept to
      // start again from), never sent again blindly.
      if (err?.code === 'changed' || err?.code === 'gone' || err?.outcome === 'unknown') {
        editing = null;
        load();
      } else {
        // Refused or not reached: a new editor with what was typed (the one left sending stays locked).
        open = { for: null, el: null };
      }
      toast(errorText(err), 'bad', 12000);
    } finally {
      busy = false;
    }
    if (!disposed) render();
  }

  async function removeNote(note) {
    if (busy) return;
    const ok = await confirmDialog({
      title: t('sn.deleteTitle'), text: t('sn.deleteText', { title: note.title, po: order.number }), confirmLabel: t('sn.deleteConfirm'), cancelLabel: t('rh.keep'), danger: true,
    });
    if (!ok || disposed || busy) return;
    busy = true;
    deletingId = note.id;
    render();
    // An editor left open on the page keeps what is typed; its Save waits for the delete.
    const saveOpen = el.querySelector('[data-testid="po-shared-save"]');
    if (saveOpen) saveOpen.disabled = true;
    try {
      const out = await ctx.service.deleteSharedNote(order, note);
      take(out.notes);
      toast(t(out.already ? 'sn.deletedAlready' : 'sn.deletedToast', { po: order.number }), out.already ? 'info' : 'ok');
    } catch (err) {
      take(err?.notes);
      if (err?.code === 'changed') load();
      toast(errorText(err), 'bad', 12000);
    } finally {
      busy = false;
      deletingId = null;
      if (saveOpen) saveOpen.disabled = false;
    }
    if (!disposed) render();
  }

  function body() {
    if (state === 'unavailable') return [h('p', { class: 'muted sn-unavailable', 'data-testid': 'po-shared-unavailable' }, t('sn.unavailable'))];
    if (state === 'loading') return [h('div', { class: 'muted pd-wait-row', 'data-testid': 'po-shared-loading' }, dataWait(t('sn.reading'), { testId: 'po-shared-wait' }), h('span', null, t('sn.reading')))];
    if (state === 'error') {
      return [h('div', { class: 'banner warn', 'data-testid': 'po-shared-failed', style: { marginBottom: 0 } }, icon('alert'),
        h('div', { class: 'grow' }, t('sn.failed', { error: errorText(failure) })),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-shared-retry', onclick: busyClick(load) }, icon('refresh', { size: 14 }), t('s.retry')))];
    }
    if (editing == null) open = { for: null, el: null };
    const shown = shownNotes();
    const hidden = notes.length - shown.length;
    const list = shown.map((n) => (editing === n.id ? h('li', { class: 'sn-note editing' }, editorOf(n)) : noteItem(n)));
    const toggle = h('label', { class: 'pref-check sn-tech-toggle', title: t('sn.technicalTip') },
      h('input', {
        type: 'checkbox', checked: showTechnical(), 'data-testid': 'po-shared-technical-toggle',
        onchange: busyClick(async (e) => {
          await ctx.saveSettings({ [TECHNICAL_SETTING]: e.target.checked });
          ctx.noteEvents?.dispatchEvent(new Event('technical'));
          render();
        }, { quiet: true }),
      }),
      h('span', null, t('sn.technicalShow'), hidden ? h('span', { class: 'muted', 'data-testid': 'po-shared-technical-hidden' }, ` (${tn('sn.technicalHidden', hidden)})`) : null));
    return [
      failure ? h('p', { class: 'muted sn-stale', 'data-testid': 'po-shared-stale' }, icon('alert', { size: 14 }), t('sn.stale', { error: errorText(failure) })) : null,
      toggle,
      shown.length ? h('ul', { class: 'sn-list' }, ...list) : editing === 'new' ? null : h('p', { class: 'muted pn-empty', 'data-testid': 'po-shared-empty' }, t('sn.empty')),
      editing === 'new' ? editorOf(null) : null,
      editing === 'new' ? null : h('div', { class: 'pn-foot' },
        reading ? h('span', { class: 'muted' }, dataWait(t('sn.reading'), { testId: 'po-shared-wait' })) : h('span'),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-shared-add', disabled: busy || editing != null, onclick: () => { editing = 'new'; render(); } },
          icon('plus', { size: 14 }), t('sn.add'))),
    ].filter(Boolean);
  }

  // An editor on the page stays where it is, never taken out of it (a click pressed on it and the focus would be lost):
  // what is around it is replaced.
  function draw(parent, nodes, held) {
    const i = held ? nodes.findIndex((n) => n.contains(held.mark)) : -1;
    const old = i < 0 ? null : [...parent.childNodes].find((n) => n.contains(held.editor));
    if (!old) {
      parent.replaceChildren(...nodes);
      return;
    }
    for (const n of [...parent.childNodes]) if (n !== old) n.remove();
    old.before(...nodes.slice(0, i));
    old.after(...nodes.slice(i + 1));
    if (old !== held.editor) draw(old, [...nodes[i].childNodes], held);
  }

  function render() {
    if (disposed) return;
    el.dataset.state = state;
    place = open.el && el.contains(open.el) ? { editor: open.el, mark: h('span') } : null;
    const nodes = [head(), ...body(), h('p', { class: 'help pn-help' }, t('sn.help'))];
    draw(el, nodes, place);
    place = null;
    count();
  }

  render();
  load();
  return {
    el,
    reload: load,
    dispose: () => {
      disposed = true;
      ctx.ownerEvents?.removeEventListener('notes', onOwnerNotes);
      ctx.ownerEvents?.removeEventListener('read', onOwnerNotes);
      ctx.linkEvents?.removeEventListener('notes', onOwnerNotes);
      ctx.noteEvents?.removeEventListener('technical', onTechnical);
    },
  };
}
