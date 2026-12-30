// Export and import of PO Boost files (lib/backup.js): downloads, the file chooser and the import dialog.
// A file is untrusted: what it holds is only ever shown as text, and only what lib/backup.js accepted is saved.
import { h, icon } from './dom.js';
import { openModal, toast, busyClick, copyText } from './components.js';
import { downloadBlob } from './exports.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDateTime } from '../lib/format.js';
import * as store from '../lib/store.js';
import { planImport, applyImport, ImportError, ExportError, MAX_FILE_BYTES, toJsonText } from '../lib/backup.js';
import { matchFingerprints, mapTags, marksOf } from '../lib/marks.js';
import { isProtected, readProtected, protectBackup, unprotectBackup, passwordProblem, PASSWORD_MAX } from '../lib/protect.js';
import { interfaceOf } from '../lib/features.js';
import { BOOK_KEYS } from '../lib/budget-book.js';
import { OFF_KEY } from '../lib/service-state.js';
import { sealAccess, openAccess, accessProblem, planAccess } from '../lib/backup-access.js';
import { linkPolicy } from './org-links.js';
import { pageNow, keepPage } from './page-choices.js';
import { INSECURE } from '../org.js';

// Read and written in one go by an import, language included (journals only read: drafts with a send record never come
// back).
const IMPORT_KEYS = [
  store.KEYS.templates, store.KEYS.drafts, store.KEYS.history, store.KEYS.periods, store.KEYS.marks, store.KEYS.receiptMonths, store.KEYS.recent,
  store.KEYS.poNotes, store.KEYS.followups, store.KEYS.settings, store.KEYS.journals, store.KEYS.owners, store.KEYS.attributeDefs,
  // The budget lines and the POs linked to them (1.93).
  BOOK_KEYS.book, BOOK_KEYS.links,
  // The day rates typed in, the renewals not to suggest and the services turned off (1.96).
  store.KEYS.poRates, store.KEYS.renewHidden, OFF_KEY,
];

export const downloadJson = (fileName, file) => downloadBlob(fileName, new Blob([toJsonText(file)], { type: 'application/json' }));

// Templates → Export: says what a shared file holds and lets the user leave out the prices, the lines' own references and
// the header note (lib/backup.js buildTemplatesFile). The file is not encrypted, and the dialog says so. `count`: the
// templates exported; `build(leaveOut)` returns { name, file, skipped } from the templates as stored when "Export" is
// clicked. One file per "Export". Resolves once the dialog is closed.
export function exportTemplatesDialog({ count, build }) {
  return new Promise((resolve) => {
    const include = { prices: true, references: true, note: true };
    const option = (key) => h('label', { class: 'check-row' },
      h('input', { type: 'checkbox', checked: true, 'data-testid': `templates-export-${key}`, onchange: (e) => { include[key] = e.target.checked; } }),
      h('span', null, h('b', null, t(`xt.${key}`)), h('span', { class: 'sub' }, t(`xt.${key}Help`))));
    const m = openModal({ title: tn('xt.title', count), size: 'sm', testId: 'templates-export-dialog', onClose: () => resolve() });
    const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'templates-export-cancel', onclick: () => m.close() }, t('g.cancel'));
    const goBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'templates-export-go', onclick: busyClick(run) }, icon('download', { size: 16 }), t('xp.go'));
    m.setContent(h('div', { class: 'xp' },
      h('p', { class: 'xp-text', 'data-testid': 'templates-export-holds' }, t('xt.holds')),
      option('prices'), option('references'), option('note'),
      h('p', { class: 'xp-note', 'data-testid': 'templates-export-plain' }, icon('alert', { size: 14 }), h('span', null, t('xt.plain')))));
    m.setFooter([cancelBtn, goBtn]);

    async function run() {
      const controls = [...m.el.querySelectorAll('input[type="checkbox"]'), cancelBtn];
      for (const c of controls) c.disabled = true;
      m.setDismissible(false);
      try {
        const { name, file, skipped } = await build({ prices: !include.prices, references: !include.references, note: !include.note });
        await downloadJson(name, file);
        m.setDismissible(true);
        m.close();
        if (skipped) toast(tn('xp.exportedSkipped', skipped, { file: name }), 'info', 9000);
        else toast(t('xp.exported', { file: name }), 'ok', 4000);
      } catch (err) {
        for (const c of controls) c.disabled = false;
        m.setDismissible(true);
        toast(err instanceof ExportError ? t('xp.err.tooLarge') : errorText(err), 'bad', 10000);
      }
    }
  });
}

// A password input with its show/hide button (`id` for its label).
function passwordField({ id, testId, label, autocomplete, autofocus = false }) {
  const input = h('input', {
    class: 'input', type: 'password', id, autocomplete, autofocus, spellcheck: 'false', autocapitalize: 'off', maxlength: String(PASSWORD_MAX), 'data-testid': testId,
  });
  const toggle = h('button', {
    type: 'button', class: 'pw-toggle', 'aria-controls': id, 'data-testid': `${testId}-show`,
    onclick: () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      paint();
    },
  });
  function paint() {
    const shown = input.type === 'text';
    const name = t(shown ? 'xp.hide' : 'xp.show');
    toggle.setAttribute('aria-pressed', String(shown));
    toggle.setAttribute('aria-label', name);
    toggle.title = name;
    toggle.replaceChildren(icon(shown ? 'eyeOff' : 'eye', { size: 16 }));
  }
  paint();
  const el = h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'pw-wrap' }, input, toggle));
  return { el, input };
}

// Settings → Export a backup: always protected by a password (the whole file encrypted, lib/protect.js). `build({ notes })`
// returns { name, file, skipped }; `notes`: how many notes on POs this browser keeps, in the file unless the user unticks
// them (1.55); `followups`: how many follow-ups of POs (1.66), the same. `access` (1.96): gives the access to the
// organization's settings as it is now (lib/backup-access.js collectAccess), null when there is none to offer; ticked, it is
// encrypted with a code of its own, shown once after the file is saved, and left out when it cannot be. One file per
// "Export"; neither the password nor the code is ever kept. Resolves once the dialog is closed.
export function exportBackupDialog({ build, notes = 0, followups = 0, access = null }) {
  return new Promise((resolve) => {
    const touched = { password: false, confirm: false };
    const pw = passwordField({ id: 'backup-password', testId: 'backup-password', label: t('xp.password'), autocomplete: 'new-password', autofocus: true });
    const again = passwordField({ id: 'backup-password-confirm', testId: 'backup-password-confirm', label: t('xp.passwordConfirm'), autocomplete: 'new-password' });
    const error = h('div', { class: 'error', role: 'alert', 'data-testid': 'backup-password-error', hidden: true });
    const fields = h('div', { class: 'xp-fields' }, pw.el, h('div', { class: 'field' }, again.el, h('div', { class: 'help' }, t('xp.passwordHint')), error));
    const notesBox = notes ? h('input', { type: 'checkbox', checked: true, 'data-testid': 'backup-notes' }) : null;
    const notesPart = notesBox ? h('label', { class: 'check-row', 'data-testid': 'backup-notes-row' }, notesBox,
      h('span', null, h('b', null, tn('xp.notes', notes)), h('span', { class: 'sub' }, t('xp.notesHelp')))) : null;
    const followupsBox = followups ? h('input', { type: 'checkbox', checked: true, 'data-testid': 'backup-followups' }) : null;
    const followupsPart = followupsBox ? h('label', { class: 'check-row', 'data-testid': 'backup-followups-row' }, followupsBox,
      h('span', null, h('b', null, tn('xp.followups', followups)), h('span', { class: 'sub' }, t('xp.followupsHelp')))) : null;
    const accessBox = access ? h('input', { type: 'checkbox', checked: true, 'data-testid': 'backup-access' }) : null;
    const accessPart = accessBox ? h('label', { class: 'check-row', 'data-testid': 'backup-access-row' }, accessBox,
      h('span', null, h('b', null, t('xp.access')), h('span', { class: 'sub' }, t('xp.accessHelp')))) : null;
    const m = openModal({ title: t('xp.dialogTitle'), size: 'sm', testId: 'backup-dialog', onClose: () => resolve() });
    const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'backup-cancel', onclick: () => m.close() }, t('g.cancel'));
    const goBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'backup-go', onclick: busyClick(run) }, icon('download', { size: 16 }), t('xp.go'));
    m.setContent(h('div', { class: 'xp' },
      h('p', { class: 'xp-note calm', 'data-testid': 'backup-protected' }, icon('lock', { size: 14 }), h('span', null, t('xp.protectHelp'))),
      fields, accessPart, notesPart, followupsPart));
    m.setFooter([cancelBtn, goBtn]);

    const same = () => pw.input.value.normalize('NFC') === again.input.value.normalize('NFC');
    const problem = () => passwordProblem(pw.input.value) || (same() ? null : 'mismatch');
    // Said once the user left a field, or typed as much in the second one: never while still typing the first.
    function refresh() {
      const now = problem();
      if (!goBtn.dataset.busy) goBtn.disabled = !!now;
      const shown = (now === 'short' && touched.password && pw.input.value) || now === 'long'
        || (now === 'mismatch' && (touched.confirm || [...again.input.value].length >= [...pw.input.value].length)) ? now : null;
      error.hidden = !shown;
      error.textContent = shown ? t(`xp.err.${shown}`) : '';
      pw.input.closest('.field').classList.toggle('invalid', shown === 'short' || shown === 'long');
      again.input.closest('.field').classList.toggle('invalid', shown === 'mismatch');
    }
    for (const [field, key] of [[pw, 'password'], [again, 'confirm']]) {
      field.input.addEventListener('input', refresh);
      field.input.addEventListener('blur', () => { touched[key] = true; refresh(); });
      field.input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (field === pw) again.input.focus();
        else if (!goBtn.disabled) goBtn.click();
      });
    }
    refresh();

    async function run() {
      if (problem()) return;
      const password = pw.input.value;
      const controls = [pw.input, again.input, cancelBtn, notesBox, followupsBox, accessBox].filter(Boolean);
      for (const c of controls) c.disabled = true;
      m.setDismissible(false);
      try {
        const parts = { notes: notesBox ? notesBox.checked : false, followups: followupsBox ? followupsBox.checked : false };
        const write = async (section) => {
          const { name, file, skipped } = await build({ ...parts, access: section });
          await downloadJson(name, await protectBackup(file, password));
          return { name, skipped };
        };
        // Encrypted with its own code, or not in the file at all: never behind the password alone.
        let sealed = accessBox?.checked ? await sealedAccess() : null;
        let made;
        try {
          made = await write(sealed?.section ?? null);
        } catch (err) {
          if (!sealed || !(err instanceof ExportError)) throw err;
          sealed = null;
          made = await write(null);
        }
        const { name, skipped } = made;
        pw.input.value = '';
        again.input.value = '';
        if (sealed) showCode(sealed.code);
        else {
          m.setDismissible(true);
          m.close();
        }
        if (accessBox?.checked && !sealed) toast(t('xp.accessLeftOut', { file: name }), 'bad', 15000);
        else if (skipped) toast(tn('xp.exportedSkipped', skipped, { file: name }), 'info', 9000);
        else toast(t('xp.exportedProtected', { file: name }), 'ok', 5000);
      } catch (err) {
        for (const c of controls) c.disabled = false;
        m.setDismissible(true);
        toast(err instanceof ExportError ? t('xp.err.tooLarge') : errorText(err), 'bad', 10000);
      }
    }

    async function sealedAccess() {
      try {
        const found = await access();
        return found ? await sealAccess(found) : null;
      } catch {
        return null;
      }
    }

    // The code is shown here and nowhere else: only its own button closes the dialog.
    function showCode(code) {
      m.setTitle(t('xp.codeTitle'));
      const copyBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'backup-code-copy', onclick: () => copyText(code, t('xp.codeCopied')) }, icon('copy', { size: 16 }), t('xp.codeCopy'));
      m.setContent(h('div', { class: 'xp', 'data-testid': 'backup-code-pane' },
        h('p', { class: 'xp-text' }, t('xp.codeText')),
        h('div', { class: 'xp-code' }, h('output', { class: 'mono', 'data-testid': 'backup-code', 'aria-label': t('xp.code') }, code), copyBtn),
        h('p', { class: 'xp-note', 'data-testid': 'backup-code-note' }, icon('alert', { size: 14 }), h('span', null, t('xp.codeKeep')))));
      m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'backup-code-done', onclick: () => { m.setDismissible(true); m.close(); } }, t('xp.codeDone'))]);
      copyBtn.focus();
    }
  });
}

// A backup protected by a password: asked for, as many times as needed. Resolves to the backup inside (still to be
// checked like any file), or null.
function unlockDialog(fileName, file) {
  return new Promise((resolve) => {
    let result = null;
    const pw = passwordField({ id: 'unlock-password', testId: 'unlock-password', label: t('xp.password'), autocomplete: 'current-password', autofocus: true });
    const error = h('div', { class: 'error', role: 'alert', 'data-testid': 'unlock-error', hidden: true });
    pw.el.append(error);
    const m = openModal({ title: t('im.unlockTitle'), size: 'sm', testId: 'unlock-dialog', onClose: () => resolve(result) });
    const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'unlock-cancel', onclick: () => m.close() }, t('g.cancel'));
    const goBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'unlock-go', disabled: true, onclick: busyClick(run) }, icon('lock', { size: 16 }), t('im.unlockGo'));
    pw.input.addEventListener('input', () => {
      if (!goBtn.dataset.busy) goBtn.disabled = !pw.input.value;
      error.hidden = true;
      pw.el.classList.remove('invalid');
    });
    pw.input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (!goBtn.disabled) goBtn.click();
    });
    m.setContent(h('div', { class: 'xp' },
      h('div', { class: 'im-source' }, icon('lock', { size: 20 }), h('div', { class: 'grow' }, h('div', { class: 'nm' }, fileName), h('div', { class: 'sub' }, t('im.unlockText')))),
      pw.el));
    m.setFooter([cancelBtn, goBtn]);

    async function run() {
      if (!pw.input.value) return;
      pw.input.disabled = true;
      cancelBtn.disabled = true;
      m.setDismissible(false);
      try {
        result = await unprotectBackup(file, pw.input.value);
      } catch (err) {
        pw.input.disabled = false;
        cancelBtn.disabled = false;
        m.setDismissible(true);
        if (err instanceof ImportError && err.code === 'wrong_password') {
          error.hidden = false;
          error.textContent = t('im.err.wrongPassword');
          pw.el.classList.add('invalid');
          pw.input.focus();
          pw.input.select();
          return;
        }
        m.close();
        toast(importErrorText(err), 'bad', 10000);
        return;
      }
      pw.input.value = '';
      m.setDismissible(true);
      m.close();
    }
  });
}

// The access to the organization's settings a backup holds: its own code, asked for as many times as needed. Resolves to
// { access } once opened, { problem: 'damaged' } for a part that cannot be read, or { problem: 'skipped' } without its code.
function accessDialog(fileName, section) {
  return new Promise((resolve) => {
    let result = { problem: 'skipped' };
    const input = h('input', {
      class: 'input mono', type: 'text', id: 'access-code', autocomplete: 'off', autofocus: true, spellcheck: 'false', autocapitalize: 'characters', maxlength: '120',
      'aria-describedby': 'access-code-help access-code-error', 'data-testid': 'access-code',
    });
    const error = h('div', { class: 'error', role: 'alert', id: 'access-code-error', 'data-testid': 'access-error', hidden: true });
    const field = h('div', { class: 'field' }, h('label', { for: 'access-code' }, t('xp.code')), input, h('div', { class: 'help', id: 'access-code-help' }, t('im.access.codeHelp')), error);
    const m = openModal({ title: t('im.access.title'), size: 'sm', testId: 'access-dialog', onClose: () => { input.value = ''; resolve(result); } });
    const skipBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'access-skip', onclick: () => m.close() }, t('im.access.skip'));
    const goBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'access-go', disabled: true, onclick: busyClick(run) }, icon('lock', { size: 16 }), t('im.unlockGo'));
    input.addEventListener('input', () => {
      if (!goBtn.dataset.busy) goBtn.disabled = !input.value.trim();
      error.hidden = true;
      field.classList.remove('invalid');
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (!goBtn.disabled) goBtn.click();
    });
    m.setContent(h('div', { class: 'xp' },
      h('div', { class: 'im-source' }, icon('building', { size: 20 }), h('div', { class: 'grow' }, h('div', { class: 'nm' }, fileName), h('div', { class: 'sub' }, t('im.access.text')))),
      field,
      h('p', { class: 'xp-note calm' }, icon('info', { size: 14 }), h('span', null, t('im.access.without')))));
    m.setFooter([skipBtn, goBtn]);

    async function run() {
      const opened = await openAccess(section, input.value);
      if (!m.open) return;
      if (opened.access || opened.problem === 'damaged' || opened.problem === 'newer') {
        result = opened;
        m.close();
        return;
      }
      error.hidden = false;
      error.textContent = t(`im.access.err.${opened.problem}`);
      field.classList.add('invalid');
      input.focus();
      input.select();
    }
  });
}

// What becomes of the access to the organization's settings a backup holds: { state, settings?, layers?, records? } (planAccess),
// or why it is not opened: 'demo' (nothing of the demo's changes the user's own), 'newer', 'damaged' or 'skipped'.
async function readAccessPart(section, fileName) {
  if (store.areaInUse() === 'memory') return { state: 'demo' };
  const broken = accessProblem(section);
  const opened = broken ? { problem: broken } : await accessDialog(fileName, section);
  if (opened.problem) return { state: opened.problem };
  return planAccess(opened.access, await store.getAll(), { policy: linkPolicy(), insecure: INSECURE });
}

// A hidden file input and a guarded way to open it: a double click opens one file chooser, one file is handled at a
// time, and the same file can be chosen again.
export function fileChooser({ testId, onFile }) {
  let openedAt = 0;
  let handling = false;
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': testId,
    onchange: async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file || handling) return;
      handling = true;
      try {
        await onFile(file);
      } finally {
        handling = false;
      }
    },
  });
  const open = () => {
    if (handling || Date.now() - openedAt < 1000) return;
    openedAt = Date.now();
    input.click();
  };
  return { input, open };
}

const PART_NAMES = { templates: 'im.part.templates', drafts: 'im.part.drafts', sent: 'im.part.sent', marks: 'im.part.marks', notes: 'im.part.notes', followups: 'im.part.followups', owners: 'im.part.owners', attributes: 'im.part.attributes', budgets: 'im.part.budgets', budgetBook: 'im.part.budgets', budgetLinks: 'im.part.budgets', rates: 'im.part.rates', renewals: 'im.part.renewals', recent: 'im.where.recent', preferences: 'im.where.preferences', file: 'im.where.file' };

export function importErrorText(err) {
  if (!(err instanceof ImportError)) return t('im.err.read');
  if (err.code === 'newer') return t('im.err.newer');
  if (err.code === 'locked') return t('im.err.locked');
  if (err.code === 'wrong_password') return t('im.err.wrongPassword');
  if (err.code === 'unprotected') return t('im.err.unprotected');
  if (err.code !== 'damaged') return t('im.err.notPoBoost');
  const { part, index } = err.detail || {};
  const where = index ? t(`im.where.${part}`, { n: index }) : t(PART_NAMES[part] || 'im.where.file');
  return t('im.err.damaged', { where });
}

// Reads a chosen file, checks it as a whole and asks what to import. `scope`: 'all' (Settings) or 'templates'. `fresh`: PO
// Boost is being set up (views/setup.js). Resolves to { added, language, access, found } once something was imported, else
// null: `access` ({ settings, layers, records }), the organization's settings to review before they are used; `found`, what
// became of those of the file (null when it has none).
export async function importFromFile(ctx, file, { scope = 'all', fresh = false } = {}) {
  if (file.size > MAX_FILE_BYTES) {
    toast(t('im.err.tooLarge'), 'bad', 9000);
    return null;
  }
  let text;
  try {
    text = await file.text();
  } catch {
    toast(t('im.err.read'), 'bad', 9000);
    return null;
  }
  let json;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    toast(t('im.err.notJson'), 'bad', 9000);
    return null;
  }
  // A backup protected by a password: its settings checked, then opened with the password, then checked like any file.
  // A backup is only ever imported from such a file (lib/backup.js readExport).
  let unlocked = false;
  if (isProtected(json)) {
    try {
      readProtected(json);
    } catch (err) {
      toast(importErrorText(err), 'bad', 10000);
      return null;
    }
    json = await unlockDialog(file.name, json);
    if (!json) return null;
    unlocked = true;
  }
  let plan;
  let current;
  try {
    current = await store.getAll();
    plan = planImport(json, current, { scope, language: getLanguage(), unlocked, page: pageNow(ctx), fresh });
  } catch (err) {
    toast(importErrorText(err), 'bad', 10000);
    return null;
  }
  // Favorites and tags travel as fingerprints: found again by fingerprinting the POs of Talentia's lists.
  if (plan.marks) {
    plan.marks.matches = await matchFingerprints(plan.marks.items, ctx.service?.orders || []);
    const tags = mapTags(plan.marks.tags, marksOf(current[store.KEYS.marks]).tags);
    plan.marks.newTags = tags.add.length;
    plan.marks.tagsFull = tags.full.length;
  }
  const { inFile } = plan;
  if (scope === 'templates' && !inFile.templates) {
    toast(t('im.noTemplates'), 'info', 7000);
    return null;
  }
  if (!inFile.templates && !inFile.drafts && !inFile.sent && !inFile.marks && !inFile.budgets && !inFile.notes && !inFile.followups && !inFile.owners && !inFile.attributes && !inFile.rates && !inFile.renewals && !inFile.recent
    && !plan.language && !plan.startPage && !plan.interface && !plan.choices && !plan.access) {
    toast(t('im.empty'), 'info', 7000);
    return null;
  }
  const access = plan.access ? await readAccessPart(plan.access, file.name) : null;
  return importDialog(ctx, plan, { fileName: file.name, access });
}

function summary(added, language) {
  const parts = [
    added.templates.length ? tn('im.what.templates', added.templates.length) : null,
    added.drafts ? tn('im.what.drafts', added.drafts) : null,
    added.sent ? tn('im.what.sent', added.sent) : null,
    added.marks ? tn('im.what.marks', added.marks) : null,
    added.marksLater ? tn('im.marksLater', added.marksLater) : null,
    added.tags ? tn('im.tagsNew', added.tags) : null,
    added.budgets ? tn('im.what.budgets', added.budgets) : null,
    added.budgetLinks ? tn('im.what.budgetLinks', added.budgetLinks) : null,
    added.notes ? tn('im.what.notes', added.notes) : null,
    added.followups ? tn('im.what.followups', added.followups) : null,
    added.owners ? tn('im.what.owners', added.owners) : null,
    added.rates ? tn('im.what.rates', added.rates) : null,
    added.renewals ? tn('im.what.renewals', added.renewals) : null,
    added.attributes ? tn('im.what.attributes', added.attributes) : null,
    added.recent ? tn('im.what.recent', added.recent) : null,
    language ? t('im.what.language') : null,
    added.startPage ? t('im.what.startPage') : null,
    added.interface ? t('im.what.interface') : null,
    added.views ? tn('im.what.views', added.views) : null,
    added.choices ? t('im.what.choices') : null,
  ].filter(Boolean);
  return parts.length ? t('im.done', { what: parts.join(', ') }) : '';
}

// An interface in a few words: its view, how many features are off, the list preferences on, the role (1.66).
function interfaceText(v) {
  return [v.view ? t(`vw.${v.view}`) : null, v.featuresOff.length ? tn('im.featuresOff', v.featuresOff.length) : t('im.featuresAll'),
    ...(v.featuresOn || []).map((id) => t(`ft.${id}`)),
    v.includeColleagues ? t('st.colleagues') : null, v.compactLists ? t('st.dense') : null, v.createMode === 'page' ? t('st.createPage') : null,
    v.role ? t(`role.${v.role}`) : null].filter(Boolean).join(' · ');
}

// The other choices a file changes, by name; what the pages remember, as one.
const choiceNames = ({ settings, servicesOff, page }) => [
  ...Object.keys(settings).map((name) => t(`im.set.${name}`)), servicesOff ? t('im.set.services') : null,
  page.hideAmounts ? t('im.set.hideAmounts') : null, page.menu ? t('im.set.menu') : null, Object.keys(page.choices).length ? t('im.set.pages') : null,
].filter(Boolean);

// What PO Boost's limits kept out, or kept waiting for room (never dropped quietly).
function limits(added) {
  return [
    added.tagsLeftOut ? tn('im.tagsFull', added.tagsLeftOut) : null,
    added.marksNoRoom ? tn('im.marksNoRoom', added.marksNoRoom) : null,
    added.marksLeftOut ? tn('im.marksLeftOut', added.marksLeftOut) : null,
    added.viewsLeft ? tn('im.viewsNoRoom', added.viewsLeft) : null,
    added.coveringLeft ? tn('im.coveringNoRoom', added.coveringLeft) : null,
  ].filter(Boolean).join(' ');
}

// What the file adds, part by part, each with a box to leave it out; templates one by one. Nothing is written before
// "Import", and then all of it at once.
function importDialog(ctx, plan, { fileName, access }) {
  return new Promise((resolve) => {
    const lang = getLanguage();
    const addable = plan.templates.filter((x) => x.status === 'new');
    const choice = {
      templates: new Set(addable.map((x) => x.key)),
      drafts: plan.drafts.add.length > 0,
      sent: plan.sent.kept > 0,
      marks: !!plan.marks,
      budgets: !!plan.budgets?.any,
      notes: plan.notes?.add.length > 0,
      followups: plan.followups?.add.length > 0,
      owners: plan.owners?.add.length > 0,
      rates: plan.rates.count > 0,
      renewals: plan.renewals.count > 0,
      choices: !!plan.choices?.suggested,
      // Its code was given for it, and the setup asks again before anything is replaced.
      access: access?.state === 'use',
      attributes: plan.attributes?.add.length > 0,
      recent: plan.recent.count > 0,
      language: !!plan.language?.suggested,
      startPage: !!plan.startPage?.suggested,
      interface: !!plan.interface?.suggested,
    };
    const selected = () => choice.templates.size + (choice.drafts ? plan.drafts.add.length : 0) + (choice.sent ? plan.sent.kept : 0)
      + (choice.marks && plan.marks ? plan.marks.items.length + plan.marks.tags.length : 0)
      + (choice.budgets && plan.budgets?.any ? 1 : 0)
      + (choice.notes && plan.notes ? plan.notes.add.length : 0)
      + (choice.followups && plan.followups ? plan.followups.add.length : 0)
      + (choice.owners && plan.owners ? plan.owners.add.length : 0)
      + (choice.rates ? plan.rates.count : 0) + (choice.renewals ? plan.renewals.count : 0) + (choice.choices ? 1 : 0) + (choice.access ? 1 : 0)
      + (choice.attributes && plan.attributes ? plan.attributes.add.length : 0)
      + (choice.recent ? plan.recent.count : 0) + (choice.language && plan.language ? 1 : 0) + (choice.startPage && plan.startPage ? 1 : 0)
      + (choice.interface && plan.interface ? 1 : 0);
    const anything = addable.length || plan.drafts.add.length || plan.sent.kept || plan.marks || plan.budgets?.any || plan.notes?.add.length || plan.followups?.add.length || plan.owners?.add.length || plan.attributes?.add.length
      || plan.recent.count || plan.language
      || plan.startPage || plan.interface || plan.rates.count || plan.renewals.count || plan.choices || access?.state === 'use';
    let result = null;
    let allBox = null;

    const m = openModal({ title: t(plan.scope === 'templates' ? 'im.titleTemplates' : 'im.title'), testId: 'import-dialog', onClose: () => resolve(result) });
    const cancelBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'import-cancel', onclick: () => m.close() }, t('g.cancel'));
    const goBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'import-go', onclick: busyClick(run) }, icon('upload', { size: 16 }), t('im.go'));

    function refresh() {
      goBtn.disabled = selected() === 0;
      if (allBox) {
        allBox.checked = choice.templates.size === addable.length;
        allBox.indeterminate = choice.templates.size > 0 && choice.templates.size < addable.length;
      }
    }

    // Instead of a box, when a part adds nothing: all of it is here already, or what is left is left out on purpose.
    const noBox = (left) => h('span', { class: `im-none${left ? ' left' : ''}`, 'aria-hidden': 'true' }, left ? icon('x', { size: 12 }) : icon('check', { size: 13 }));
    const counts = (list) => h('span', { class: 'n' }, list.filter(Boolean).join(' · ') || t('im.noneToAdd'));

    // A part of the file: what it adds (with its box) or why it adds nothing.
    function part({ id, title, can, checked, onToggle, numbers, notes = [], left = false }) {
      const box = can ? h('input', { type: 'checkbox', checked, 'data-testid': `import-${id}-box`, onchange: (e) => { onToggle(e.target.checked); refresh(); } }) : null;
      return h('section', { class: `im-part${can ? '' : ' off'}`, 'data-part': id, 'data-testid': `import-${id}` },
        h(can ? 'label' : 'div', { class: 'im-head' }, box || noBox(left), h('span', { class: 't' }, title), counts(numbers)),
        ...notes.filter(Boolean).map((n) => h('p', { class: 'im-note' }, n)));
    }

    function templatesPart() {
      const present = plan.templates.filter((x) => x.status === 'present').length;
      const repeat = plan.templates.filter((x) => x.status === 'repeat').length;
      const boxes = new Map();
      const items = plan.templates.map((x) => {
        const isNew = x.status === 'new';
        const box = h('input', {
          type: 'checkbox', checked: isNew, disabled: !isNew, 'aria-label': x.name, 'data-testid': 'import-template-box',
          onchange: (e) => {
            if (e.target.checked) choice.templates.add(x.key);
            else choice.templates.delete(x.key);
            refresh();
          },
        });
        if (isNew) boxes.set(x.key, box);
        const note = isNew && x.finalName !== x.name ? t('im.renamed', { name: x.finalName })
          : x.status === 'present' && x.presentAs && x.presentAs !== x.name ? t('im.presentAs', { name: x.presentAs }) : '';
        return h('li', { class: 'im-item', 'data-status': x.status, 'data-testid': 'import-template' },
          h('label', null, box,
            h('span', { class: 'nm' }, x.name),
            h('span', { class: `im-badge ${isNew ? 'new' : 'old'}` }, t(`im.badge.${x.status}`)),
            h('span', { class: 'meta' }, [x.supplier || t('im.noSupplier'), tn('im.lines', x.lines), displayMoney(x.total, lang)].join(' · ')),
            note ? h('span', { class: `meta${isNew ? ' renamed' : ''}`, 'data-testid': isNew ? 'import-renamed' : 'import-present-as' }, note) : null));
      });
      allBox = addable.length ? h('input', {
        type: 'checkbox', checked: true, 'data-testid': 'import-templates-box',
        onchange: (e) => {
          for (const [key, box] of boxes) {
            box.checked = e.target.checked;
            if (e.target.checked) choice.templates.add(key);
            else choice.templates.delete(key);
          }
          refresh();
        },
      }) : null;
      return h('section', { class: `im-part${allBox ? '' : ' off'}`, 'data-part': 'templates', 'data-testid': 'import-templates' },
        h(allBox ? 'label' : 'div', { class: 'im-head' }, allBox || noBox(), h('span', { class: 't' }, t('im.part.templates')),
          counts([addable.length ? t('im.toAdd', { n: addable.length }) : null, present ? tn('im.present', present) : null, repeat ? tn('im.repeat', repeat) : null])),
        h('ul', { class: 'im-list' }, ...items));
    }

    function otherParts() {
      const { drafts, sent, marks, budgets, notes, recent, language } = plan;
      const found = marks ? marks.matches.filter(Boolean).length : 0;
      return [
        drafts.add.length || drafts.present || drafts.sent ? part({
          id: 'drafts', title: t('im.part.drafts'), can: drafts.add.length > 0, checked: choice.drafts, onToggle: (v) => { choice.drafts = v; },
          numbers: [drafts.add.length ? t('im.toAdd', { n: drafts.add.length }) : null, drafts.present ? tn('im.present', drafts.present) : null],
          notes: [drafts.sent ? tn('im.draftsSent', drafts.sent) : null], left: !drafts.present,
        }) : null,
        sent.add.length || sent.present ? part({
          id: 'sent', title: t('im.part.sent'), can: sent.kept > 0, checked: choice.sent, onToggle: (v) => { choice.sent = v; },
          numbers: [sent.kept ? t('im.toAdd', { n: sent.kept }) : null, sent.present ? tn('im.present', sent.present) : null],
          notes: [sent.kept ? t('im.sentNote') : null, sent.add.length > sent.kept ? tn('im.sentFull', sent.add.length - sent.kept) : null],
          left: !sent.present,
        }) : null,
        marks ? part({
          id: 'marks', title: t('im.part.marks'), can: true, checked: choice.marks, onToggle: (v) => { choice.marks = v; },
          numbers: [found ? tn('im.marksFound', found) : null, marks.items.length - found ? tn('im.marksLater', marks.items.length - found) : null,
            marks.newTags ? tn('im.tagsNew', marks.newTags) : null],
          notes: [t('im.marksNote'), marks.tagsFull ? tn('im.tagsFull', marks.tagsFull) : null],
        }) : null,
        plan.inFile.budgets ? part({
          id: 'budgets', title: t('im.part.budgets'), can: budgets.any, checked: choice.budgets, onToggle: (v) => { choice.budgets = v; },
          numbers: [budgets.added ? t('im.toAdd', { n: budgets.added }) : null, budgets.filled ? tn('im.budgetsFilled', budgets.filled) : null, budgets.present ? tn('im.present', budgets.present) : null,
            budgets.linksAdded ? tn('im.budgetLinks', budgets.linksAdded) : null, budgets.linksPresent ? tn('im.budgetLinksPresent', budgets.linksPresent) : null],
          notes: [budgets.full ? tn('im.budgetsFull', budgets.full) : null],
        }) : null,
        plan.inFile.notes ? part({
          id: 'notes', title: t('im.part.notes'), can: notes.add.length > 0, checked: choice.notes, onToggle: (v) => { choice.notes = v; },
          numbers: [notes.add.length ? t('im.toAdd', { n: notes.add.length }) : null, notes.present ? tn('im.present', notes.present) : null,
            notes.differ ? tn('im.notesDiffer', notes.differ) : null],
          notes: [notes.differ ? t('im.notesKept') : null],
        }) : null,
        plan.inFile.followups ? part({
          id: 'followups', title: t('im.part.followups'), can: plan.followups.add.length > 0, checked: choice.followups, onToggle: (v) => { choice.followups = v; },
          numbers: [plan.followups.add.length ? t('im.toAdd', { n: plan.followups.add.length }) : null, plan.followups.present ? tn('im.present', plan.followups.present) : null],
          notes: [plan.followups.present ? t('im.followupsKept') : null],
        }) : null,
        plan.inFile.attributes ? part({
          id: 'attributes', title: t('im.part.attributes'), can: plan.attributes.add.length > 0, checked: choice.attributes, onToggle: (v) => { choice.attributes = v; },
          numbers: [plan.attributes.add.length ? t('im.toAdd', { n: plan.attributes.add.length }) : null, plan.attributes.present ? tn('im.present', plan.attributes.present) : null],
        }) : null,
        plan.inFile.owners ? part({
          id: 'owners', title: t('im.part.owners'), can: plan.owners.add.length > 0, checked: choice.owners, onToggle: (v) => { choice.owners = v; },
          numbers: [plan.owners.add.length ? t('im.toAdd', { n: plan.owners.add.length }) : null, plan.owners.present ? tn('im.present', plan.owners.present) : null,
            plan.owners.differ ? tn('im.ownersDiffer', plan.owners.differ) : null],
          notes: [plan.owners.differ ? t('im.ownersKept') : null],
        }) : null,
        ...['rates', 'renewals'].map((id) => (plan.inFile[id] ? part({
          id, title: t(`im.part.${id}`), can: plan[id].count > 0, checked: choice[id], onToggle: (v) => { choice[id] = v; },
          numbers: [plan[id].count ? t('im.toAdd', { n: plan[id].count }) : null, plan[id].present ? tn('im.present', plan[id].present) : null,
            plan[id].differ ? tn('im.otherHere', plan[id].differ) : null],
          notes: [plan[id].differ ? t('im.otherKept') : null],
        }) : null)),
        plan.inFile.recent ? part({
          id: 'recent', title: t('im.part.recent'), can: recent.count > 0, checked: choice.recent, onToggle: (v) => { choice.recent = v; },
          numbers: [recent.count ? t('im.toAdd', { n: recent.count }) : t('im.allPresent')], notes: [recent.count ? t('im.recentNote') : null],
        }) : null,
        plan.startPage ? part({
          id: 'start-page', title: t('im.part.startPage'), can: true, checked: choice.startPage, onToggle: (v) => { choice.startPage = v; },
          numbers: [t('im.startPageUse', { page: t(`nav.${plan.startPage.value}`) })],
          notes: [t('im.startPageNow', { page: t(`nav.${store.startPageOf(ctx.settings)}`) })],
        }) : null,
        language ? part({
          id: 'language', title: t('im.part.language'), can: true, checked: choice.language, onToggle: (v) => { choice.language = v; },
          numbers: [t('im.languageUse', { lang: t(`lang.${language.value}`) })], notes: [t('im.languageNow', { lang: t(`lang.${lang}`) })],
        }) : null,
        plan.interface ? part({
          id: 'interface', title: t('im.part.interface'), can: true, checked: choice.interface, onToggle: (v) => { choice.interface = v; },
          numbers: [interfaceText(plan.interface.value), plan.interfaceAdds.views ? tn('im.what.views', plan.interfaceAdds.views) : null].filter(Boolean),
          notes: [t('im.interfaceNow', { what: interfaceText(interfaceOf(ctx.settings)) }), limits(plan.interfaceAdds) || null],
        }) : null,
        plan.choices ? part({
          id: 'choices', title: t('im.part.choices'), can: true, checked: choice.choices, onToggle: (v) => { choice.choices = v; },
          numbers: [tn('im.choicesN', choiceNames(plan.choices).length)], notes: [choiceNames(plan.choices).join(', '), plan.choices.replaces ? t('im.choicesReplace') : null],
        }) : null,
      ];
    }

    // The organization's settings and what reads them again: first, as nothing works without them on a new computer.
    function accessPart() {
      if (!access) return null;
      const { state, settings } = access;
      const can = state === 'use';
      const about = settings ? [settings.name, settings.revision != null ? t('cfg.revision', { n: settings.revision }) : null].filter(Boolean).join(', ') : '';
      return part({
        id: 'access', title: t('im.part.access'), can, checked: choice.access, onToggle: (v) => { choice.access = v; },
        numbers: [can || state === 'same' ? about || t('im.access.found') : t('im.access.notRestored')], notes: [t(`im.access.${state}`)], left: state !== 'same',
      });
    }

    const source = [t(`im.kind.${plan.kind}`), plan.exportedAt ? t('im.exportedAt', { when: displayDateTime(plan.exportedAt, lang) }) : '', plan.exportedWith]
      .filter(Boolean).join(' · ');
    const onlyTemplates = plan.scope === 'templates' && (plan.inFile.drafts || plan.inFile.sent || plan.inFile.marks || plan.inFile.recent);
    m.setContent(h('div', { class: 'im' },
      h('div', { class: 'im-source', 'data-testid': 'import-source' }, icon('file', { size: 20 }),
        h('div', { class: 'grow' }, h('div', { class: 'nm' }, fileName), h('div', { class: 'sub' }, source))),
      onlyTemplates ? h('div', { class: 'banner info', 'data-testid': 'import-only-templates' }, icon('info'), h('div', { class: 'grow' }, t('im.onlyTemplates'))) : null,
      anything || (access && access.state !== 'same') ? null : h('div', { class: 'banner ok', 'data-testid': 'import-nothing' }, icon('check'), h('div', { class: 'grow' }, t('im.nothing'))),
      accessPart(),
      plan.templates.length ? templatesPart() : null,
      plan.scope === 'all' ? otherParts() : null,
      h('p', { class: 'im-rules' }, icon('shield', { size: 14 }), h('span', null, t('im.rules')))));
    m.setFooter(anything ? [cancelBtn, goBtn] : [h('button', { type: 'button', class: 'btn primary', 'data-testid': 'import-close', onclick: () => m.close() }, t('g.close'))]);
    refresh();

    async function run() {
      if (!selected()) return;
      // What was ticked when "Import" was clicked is what is imported: the boxes stay as they are until it is done.
      const chosen = { ...choice, templates: new Set(choice.templates) };
      const boxes = [...m.el.querySelectorAll('input[type="checkbox"]')].filter((b) => !b.disabled);
      for (const b of boxes) b.disabled = true;
      m.setDismissible(false);
      cancelBtn.disabled = true;
      let added;
      try {
        // Talentia's lists may have loaded since the dialog opened: what they show now is found now.
        if (chosen.marks && plan.marks) plan.marks.matches = await matchFingerprints(plan.marks.items, ctx.service?.orders || []);
        await store.updateMany(IMPORT_KEYS, (current) => {
          const out = applyImport(plan, chosen, current);
          added = out.added;
          return out.updates;
        });
        if (added.choices) await keepPage(ctx, added.choices.page);
      } catch (err) {
        for (const b of boxes) b.disabled = false;
        m.setDismissible(true);
        cancelBtn.disabled = false;
        toast(t('im.err.write', { message: errorText(err) }), 'bad', 10000);
        return;
      }
      const { settings, layers, records } = access || {};
      result = { added, language: added.language, access: chosen.access ? { settings, layers, records } : null, found: access?.state ?? null };
      m.close();
      // Saved with the rest: only shown here.
      if (added.language) ctx.showLanguage(added.language);
      if (added.interface || added.startPage || added.choices) await ctx.reloadSettings?.();
      // Lists loading while this was written: their POs are matched now rather than at their next load.
      if (added.marksLater) ctx.syncMarks?.().catch(() => {});
      const text = summary(added, !!added.language);
      const kept = limits(added);
      if (text || (!kept && !chosen.access)) toast(text || t('im.nothingNew'), text ? 'ok' : 'info', 6000);
      if (kept) toast(kept, 'info', 12000);
    }
  });
}
