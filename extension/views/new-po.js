import { h, icon, clear, debounce } from '../ui/dom.js';
import { pickList } from '../ui/list-field.js';
import { guideLink } from '../ui/guide-link.js';
import { createCombobox } from '../ui/combobox.js';
import { toast, confirmDialog, promptDialog, attachMenu, menuItem, busyClick } from '../ui/components.js';
import { t, tn, relativeTime, getLanguage, errorText } from '../lib/i18n.js';
import {
  validateDraft, blockingIssues, draftTotal, cloneAsNewDraft, newLine, isEmptyDraft, LIMITS, lineReference, ownReference, referencePrefix,
  splitByYear, withBudgetYears, currentYear, nameRoom,
} from '../lib/model.js';
import { parseUserNumber, lineTotal, displayMoney, displayNumber, displayDate, displayDateTime, todayIso, numberFormat, localeOf } from '../lib/format.js';
import { knownIdsIn, referenceWithLine } from '../lib/budget-book.js';
import * as store from '../lib/store.js';
import { UNSAFE_TO_RESEND, Phase } from '../lib/talentia/service.js';
import { openReview, checkJournalStatus } from './review.js';
import { createLineLookupState } from '../lib/line-lookup-state.js';
import { poBoostTag } from '../ui/lifecycle.js';
import { isOn, hrefOf } from '../lib/features.js';
import { createModeOf, STEPS, isStep, stepOfField, stepCounts, landingStep, nextStep, previousStep } from '../lib/wizard.js';
import { reuseSources, useSource, startScreen, lastPurchaseFrom } from './new-po-start.js';
import { startCarried } from '../ui/carry-over.js';
import { fileSize, kindIcon } from '../ui/attachments.js';
import { budgetLinePicker, lineValue } from '../ui/budget-link.js';
import { articleGuideFor, guideEntry, guideSearchText, guideLabels } from '../lib/article-guide.js';
import { guideOption, guideNote, guideButton, openArticleGuide } from '../ui/article-guide.js';

const HEADER_CHECKS = [
  ['company', 'f.company'], ['supplier', 'f.supplier'], ['description', 'f.description'], ['department', 'f.department'], ['nature', 'f.nature'],
  ['realizationDate', 'f.realizationDate'],
];
const LINE_CHECKS = [['category', 'f.category'], ['subcategory', 'f.subcategory'], ['item', 'f.item'], ['reference', 'f.reference'],
  ['description', 'f.lineDescription'], ['quantity', 'f.quantity'], ['unit', 'f.unit'], ['unitPrice', 'f.unitPrice']];
// Line 1 keeps the historic test ids; line n+1 gets a "-n" suffix.
const tid = (base, i) => (i === 0 ? base : `${base}-${i}`);
// Validation codes that say a field is empty.
const MISSING = new Set(['v.required', 'v.pickFromList', 'v.dateChoose', 'v.number', 'v.chooseSplit', 'v.oneLine']);

// Where a copied draft comes from, in a sentence: a PO (its label is "PO <number>", as stored), a template, or a draft.
function sourceText(from) {
  const po = /^PO (\S+)$/.exec(from.label || '')?.[1];
  if (po) return t('np.from.po', { po });
  return from.kind === 'template' ? t('np.from.template', { name: from.label }) : t('np.from.other', { label: from.label || '—' });
}

export function renderNewPo(ctx, root) {
  const service = ctx.service;
  const lang = getLanguage();
  let draft = structuredClone(ctx.draft);
  // Lines one per budget year each have their year (a draft of an earlier version may lack some).
  if (draft.linesSplit === 'year' && draft.lines.some((l) => !l.budgetYear)) {
    draft.lines = withBudgetYears(draft.lines);
  }
  let journal = null;
  const fields = {};
  const touched = new Set();
  let showAll = false;
  let destroyed = false;
  // Guided: the step shown ('start', then lib/wizard.js STEPS), the steps seen, those Next was tried on.
  const guided = createModeOf(ctx.settings) === 'guided';
  let step = null;
  const visited = new Set();
  const tried = new Set();
  let startView = null;
  const lineState = createLineLookupState((nature) => service.ensureLineLookups(nature, draft.company), () => { if (!destroyed) renderLineNote(); });

  const isConnected = () => service.state.status === 'connected';
  const locked = () => journal && UNSAFE_TO_RESEND.has(journal.phase);
  // The organization's article guide (1.88) for the PO's company: each article's budget heading; none, nothing shown.
  const articleGuide = () => articleGuideFor(ctx.config?.org, draft.company || service.company);
  const openGuide = () => { const g = articleGuide(); if (g) openArticleGuide(g, { labels: guideLabels(ctx.config?.org) }); };

  // A view left (another page, another draft) never writes: a lookup answered late would put its draft back. Nor does
  // one whose draft is no longer the one being edited, before it is drawn again (Start over, a copy, a new PO from…).
  // `auto`: PO Boost fills in a label or a detail, the user typed nothing.
  function commit(mutator, { touch, auto = false } = {}) {
    if (destroyed || ctx.draft?.id !== draft.id) return;
    mutator(draft);
    if (touch) touched.add(touch);
    ctx.saveDraft(draft, { auto });
    refresh();
  }

  // ----- field scaffold -----
  // `tip`: what the field is for, shown when the pointer rests on its name (ui/tooltip.js) and read with the field by
  // screen readers.
  function field(key, { label, tip, optional, help, control, input = null, counter, action, cls = '' }) {
    const err = h('div', { class: 'error', hidden: true });
    const target = input || (control.matches?.('input,textarea') ? control : control.querySelector?.('input,textarea,.lf-field'));
    const controlId = target?.id || control.id || '';
    const tipId = tip ? `tip-${key.replace(/[^A-Za-z0-9_-]/g, '-')}` : null;
    if (tipId && target) target.setAttribute('aria-describedby', [target.getAttribute('aria-describedby'), tipId].filter(Boolean).join(' '));
    const el = h('div', { class: `field ${cls}`, 'data-field': key },
      h('div', { class: 'field-row' },
        h('label', { for: controlId || null }, tip ? h('span', { class: 'tip-target', 'data-tip': tip, 'data-testid': `tip-${key}` }, label) : label,
          optional ? h('span', { class: 'opt' }, `(${t('f.optional')})`) : null),
        h('span', { class: 'tail' }, action || null, counter || null)),
      control,
      help ? h('div', { class: 'help' }, help) : null,
      tipId ? h('span', { id: tipId, class: 'sr-only' }, tip) : null,
      err);
    fields[key] = { el, err, focus: () => (control.querySelector?.('input,textarea,button') || control).focus() };
    return el;
  }

  function counterFor(input, max) {
    const c = h('span', { class: 'counter' });
    const upd = () => {
      c.textContent = t('f.chars', { n: input.value.length, max });
      c.classList.toggle('over', input.value.length > max);
    };
    input.addEventListener('input', upd);
    upd();
    return c;
  }

  function textInput({ value, max, placeholder, testId, fieldKey, onInput, multiline }) {
    const el = h(multiline ? 'textarea' : 'input', {
      class: multiline ? 'textarea' : 'input', id: `f-${testId}`, value: value || '', maxLength: max + 20, placeholder: placeholder || '',
      'data-testid': testId, spellcheck: multiline ? 'true' : 'false', rows: multiline ? 3 : null,
    });
    if (multiline) el.value = value || '';
    el.addEventListener('input', () => onInput(el.value));
    el.addEventListener('blur', () => { touched.add(fieldKey); refresh(); });
    return el;
  }

  function numberInput({ value, testId, fieldKey, decimals, affix, onValue }) {
    // An amount (€) is blurred while amounts are hidden for a demo (ui/money-mask.js).
    const el = h('input', { class: affix ? 'input money-input' : 'input', id: `f-${testId}`, inputmode: 'decimal', autocomplete: 'off', 'data-testid': testId });
    // No thousands grouping inside the field, so what is shown always parses back to the same value.
    const fmt = numberFormat(localeOf(lang), { useGrouping: false, minimumFractionDigits: affix ? decimals : 0, maximumFractionDigits: decimals });
    const show = (v) => { el.value = v == null || Number.isNaN(v) ? '' : fmt.format(v); };
    show(value);
    el.addEventListener('input', () => onValue(el.value.trim() === '' ? null : parseUserNumber(el.value, lang)));
    el.addEventListener('blur', () => {
      const v = el.value.trim() === '' ? null : parseUserNumber(el.value, lang);
      // More decimals than allowed: left as typed, beside the message saying so (1.93.1).
      if (v != null && !Number.isNaN(v) && Math.abs(v * 10 ** decimals - Math.round(v * 10 ** decimals)) < 1e-6) show(v);
      touched.add(fieldKey);
      refresh();
    });
    return affix ? h('div', { class: 'input-affix' }, el, h('span', { class: 'affix' }, affix)) : el;
  }

  // ----- header -----
  const savedLabel = h('span', { class: 'muted', 'data-testid': 'draft-saved' });
  const startFromBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'start-from' }, icon('copy', { size: 16 }), t('np.startFrom'), icon('chevronDown', { size: 14 }));
  // Templates, when shown (Settings & help).
  const templatesOn = isOn(ctx.settings, 'templates');
  const templateBtn = templatesOn ? h('button', { type: 'button', class: 'btn', 'data-testid': 'save-template', onclick: busyClick(saveTemplate) }, icon('save', { size: 16 }), t('np.saveTemplate')) : null;
  const clearBtn = h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'clear-draft', onclick: busyClick(startOver) }, icon('refresh', { size: 16 }), t('np.clear'));
  // Guided (a start, then a step at a time) or the whole form on one page: the user's choice, remembered.
  const modeBtn = (mode, iconName) => h('button', {
    type: 'button', class: 'seg-btn', 'aria-pressed': String(createModeOf(ctx.settings) === mode), title: t(`wz.mode.${mode}Tip`), 'data-testid': `create-mode-${mode}`,
    onclick: busyClick(async () => {
      if (createModeOf(ctx.settings) === mode) return;
      await ctx.saveSettings({ createMode: mode });
      ctx.navigate('new');
    }),
  }, icon(iconName, { size: 14 }), t(`wz.mode.${mode}`));
  const modeSwitch = h('div', { class: 'seg', role: 'group', 'aria-label': t('wz.mode'), 'data-testid': 'create-mode' }, modeBtn('guided', 'wand'), modeBtn('page', 'fileText'));
  const subtitle = h('p', null, t('np.subtitle'));
  const head = h('div', { class: 'page-head' },
    // When the draft was saved sits by the title: the actions keep to the title's line (1.38).
    h('div', null, h('div', { class: 'np-title' }, h('h1', null, t('np.title'), ' ', guideLink('newPo')), savedLabel), subtitle),
    h('div', { class: 'head-actions' }, guided ? null : startFromBtn, templateBtn, clearBtn, modeSwitch));
  const banners = h('div', { 'data-testid': 'banners' });

  // ----- supplier -----
  const supplierCb = createCombobox({
    testId: 'supplier', placeholder: t('f.supplier.ph'), leadingIcon: 'building', value: draft.supplier,
    search: (q) => service.searchSuppliers(q),
    recent: () => store.recentValues('supplier'),
    onChange: async (v) => {
      commit((d) => { d.supplier = v; }, { touch: 'supplier' });
      if (v) {
        store.rememberValue('supplier', v);
        try {
          const details = await service.supplierDetails(v.code);
          if (draft.supplier?.code === v.code) commit((d) => { d.supplier = { ...d.supplier, label: details.name || d.supplier.label, details }; }, { auto: true });
        } catch { /* shown as missing address */ }
      }
    },
  });
  const addressBox = h('div', { 'data-testid': 'supplier-address' });

  // ----- like last time (1.31) -----
  // A supplier picked on a PO still empty: its latest purchase from that supplier (the user's first) fills in the
  // department, nature and lines in one click; the description and quantities stay to enter.
  const likeBox = h('div', { 'data-testid': 'like-last-box' });
  let like = { code: null, source: null, sig: '' };
  const dismissedLike = new Set();
  let likeSeq = 0;
  const blankLine = (l) => !l.category && !l.subcategory && !l.item && !l.unit && l.unitPrice == null && l.quantity == null
    && !(l.description || '').trim() && !ownReference(l);
  const likeWanted = () => !locked() && !!draft.supplier?.code && !draft.copiedFrom && !draft.department && !draft.nature
    && draft.lines.every(blankLine) && !dismissedLike.has(draft.supplier.code);
  async function updateLike() {
    if (likeWanted() && like.code !== draft.supplier.code) {
      const code = draft.supplier.code;
      like = { ...like, code, source: null };
      const my = ++likeSeq;
      let source = null;
      try { source = await lastPurchaseFrom(ctx, { supplierCode: code, company: draft.company }); } catch { /* none to offer */ }
      if (my !== likeSeq || destroyed || like.code !== code) return;
      like.source = source;
    }
    drawLike();
  }
  // Drawn again only when what it offers changes: a click on it is never lost to a redraw.
  function drawLike() {
    const s = likeWanted() && like.code === draft.supplier?.code ? like.source : null;
    const sig = s ? `${like.code}|${s.key}` : '';
    if (sig === like.sig) return;
    like.sig = sig;
    clear(likeBox);
    if (!s) return;
    likeBox.append(h('div', { class: 'like-card', 'data-testid': 'like-last', 'data-key': s.key },
      h('span', { class: 'like-icon', 'aria-hidden': 'true' }, icon('sparkles', { size: 18 })),
      h('div', { class: 'grow' },
        h('div', { class: 'like-title' }, s.by ? t('np.likeTitleBy', { by: s.by }) : t('np.likeTitle')),
        h('div', { class: 'like-po' }, s.title),
        h('div', { class: 'like-sub' }, [s.day ? displayDate(s.day, lang) : null, s.subtitle].filter(Boolean).join(' · ')),
        h('div', { class: 'like-what' }, t('np.likeWhat'))),
      h('div', { class: 'like-actions' },
        h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'like-last-use', onclick: busyClick(useLike) }, icon('copy', { size: 14 }), t('np.likeUse')),
        h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'like-last-dismiss', onclick: () => { dismissedLike.add(like.code); drawLike(); } }, t('np.likeNo')))));
  }
  async function useLike() {
    const s = like.source;
    if (!s || !likeWanted()) return;
    let loaded;
    try {
      loaded = await s.load();
    } catch (err) {
      toast(errorText(err), 'bad', 6000);
      return;
    }
    if (destroyed || !likeWanted() || draft.supplier?.code !== like.code) return;
    const from = loaded.draft;
    const kept = from.copiedFrom || {};
    // The same draft, filled in at once, saved after: this view, showing it as it was, no longer writes (1.100).
    const saved = ctx.setActiveDraft({
      ...structuredClone(draft), department: from.department, nature: from.nature, linesSplit: from.linesSplit,
      lines: from.lines.map((l) => ({ ...l, quantity: null, description: '' })), updatedAt: Date.now(),
      copiedFrom: {
        kind: 'like', chosen: true, label: kept.label || s.title, ...(kept.headerOnly ? { headerOnly: true } : {}), ...(kept.asRead ? { asRead: true } : {}), ...(kept.truncated ? { truncated: kept.truncated } : {}),
        // The PO it is like, and what it was (1.70): its review asks whether the new PO continues it.
        ...(kept.from ? { from: kept.from, basis: kept.basis } : {}),
      },
    });
    destroyed = true;
    loaded.after?.();
    ctx.navigate('new', guided ? { step: 'order' } : null);
    await saved;
  }

  // ----- order -----
  const descInput = textInput({ value: draft.description, max: LIMITS.description, testId: 'description', fieldKey: 'description', onInput: (v) => commit((d) => { d.description = v; }) });
  const departmentCb = createCombobox({
    testId: 'department', placeholder: t('f.department.ph'), leadingIcon: 'wallet', value: draft.department,
    listAll: () => service.listDepartments(), listKey: () => service.company,
    search: (q) => service.searchDepartments(q),
    recent: () => store.recentValues('department'),
    allLabel: t('f.allDepartments'), partialNote: (shown, total) => t('f.departmentsShown', { shown, total }),
    onChange: async (v) => {
      commit((d) => { d.department = v; }, { touch: 'department' });
      natureCb.resetCache();
      if (!v) return;
      store.rememberValue('department', v);
      try {
        const [details, natures] = await Promise.all([service.departmentDetails(v.code), service.listNatures(v.code)]);
        if (draft.department?.code !== v.code) return;
        commit((d) => {
          d.department = { ...d.department, axes: details.axes };
          if (d.nature && !natures.some((n) => n.code === d.nature.code)) d.nature = null;
          if (!d.nature && natures.length === 1) d.nature = { ...natures[0] };
        });
        natureCb.setValue(draft.nature);
        if (draft.nature) onNatureChosen(draft.nature, { silent: true });
      } catch { /* lookups show their own errors */ }
    },
  });
  const axesBox = h('div', { class: 'derived', 'data-testid': 'department-axes' });
  const natureCb = createCombobox({
    testId: 'nature', placeholder: t('f.nature.ph'), leadingIcon: 'tag', value: draft.nature, minChars: 0,
    loadAll: async () => ({ items: await service.listNatures(draft.department?.code) }),
    onChange: (v) => onNatureChosen(v),
  });
  const natureInfo = h('div', { class: 'derived', 'data-testid': 'nature-info' });
  const dateInput = h('input', {
    class: 'input', type: 'date', id: 'f-realizationDate', min: todayIso(), value: draft.realizationDate || '', 'data-testid': 'realizationDate',
    onchange: (e) => commit((d) => { d.realizationDate = e.target.value; }, { touch: 'realizationDate' }),
  });
  const noteInput = textInput({ value: draft.headerNote, max: LIMITS.headerNote, testId: 'headerNote', fieldKey: 'headerNote', multiline: true, onInput: (v) => commit((d) => { d.headerNote = v; }) });
  // ----- files to attach once the PO is created (1.32) -----
  // The supplier's quote and the like, chosen with the PO: listed in the review, attached right after Talentia created
  // the PO, Talentia's list then saying what it kept. Kept in this window only.
  const MAX_FILES = 10;
  const pendingFiles = () => ctx.pendingFiles?.get(draft.id) || [];
  const filesInput = h('input', {
    type: 'file', multiple: true, hidden: true, id: 'f-files', 'data-testid': 'np-files-input',
    onchange: () => {
      const files = [...filesInput.files];
      filesInput.value = '';
      addFiles(files);
    },
  });
  const filesList = h('ul', { class: 'np-files', 'data-testid': 'np-files' });
  const filesNote = h('div', { class: 'help np-files-note', 'data-testid': 'np-files-note' });
  const filesAddBtn = h('button', { type: 'button', class: 'btn sm', id: 'f-files-add', 'data-testid': 'np-files-add', onclick: () => filesInput.click() }, icon('paperclip', { size: 14 }), t('np.filesAdd'));
  const filesBox = h('div', { class: 'np-files-box', 'data-testid': 'np-files-box' },
    filesList, h('div', { class: 'np-files-actions' }, filesAddBtn, h('span', { class: 'muted' }, t('np.filesDrop'))), filesNote, filesInput);
  filesBox.addEventListener('dragover', (e) => {
    if (locked()) return;
    e.preventDefault();
    filesBox.classList.add('over');
  });
  filesBox.addEventListener('dragleave', () => filesBox.classList.remove('over'));
  filesBox.addEventListener('drop', (e) => {
    e.preventDefault();
    filesBox.classList.remove('over');
    if (!locked()) addFiles([...(e.dataTransfer?.files || [])]);
  });
  // A file already chosen (same name and size) is not added twice; at most MAX_FILES.
  function addFiles(files) {
    const list = [...pendingFiles()];
    const extra = files.filter((f) => f.size >= 0 && !list.some((x) => x.name === f.name && x.size === f.size));
    const room = MAX_FILES - list.length;
    if (extra.length > room) toast(t('np.filesMax', { max: MAX_FILES }), 'bad', 6000);
    ctx.pendingFiles.set(draft.id, [...list, ...extra.slice(0, Math.max(0, room))]);
    renderFiles();
    refresh();
  }
  function removeFile(i) {
    const list = pendingFiles().filter((_, j) => j !== i);
    if (list.length) ctx.pendingFiles.set(draft.id, list);
    else ctx.pendingFiles.delete(draft.id);
    renderFiles();
    refresh();
    filesAddBtn.focus();
  }
  // Drawn again only when the files change: a click on one is never lost to a redraw.
  let filesSig = null;
  function renderFiles() {
    const list = pendingFiles();
    const sig = `${!!locked()}|${list.map((f) => `${f.name}:${f.size}`).join('|')}`;
    if (sig === filesSig) return;
    filesSig = sig;
    clear(filesList).append(...list.map((f, i) => h('li', { class: 'np-file', 'data-testid': 'np-file' },
      icon(kindIcon(f.name), { size: 15 }), h('span', { class: 'np-file-name', title: f.name }, f.name), h('span', { class: 'muted' }, fileSize(f.size, lang)),
      h('button', {
        type: 'button', class: 'btn sm ghost', 'data-testid': 'np-file-remove', title: t('np.fileRemove', { name: f.name }), 'aria-label': t('np.fileRemove', { name: f.name }),
        onclick: () => removeFile(i),
      }, icon('x', { size: 14 })))));
    filesList.hidden = !list.length;
    filesNote.textContent = list.length ? t('np.filesKept') : '';
    filesNote.hidden = !list.length;
    filesAddBtn.disabled = !!locked() || list.length >= MAX_FILES;
  }

  const companyCb = createCombobox({
    testId: 'company', leadingIcon: 'building', value: draft.company ? { code: draft.company, label: draft.company } : null, minChars: 0,
    loadAll: async () => ({ items: await service.listCompanies() }),
    onChange: async (v) => {
      if (!v) return;
      commit((d) => { d.company = v.code; }, { touch: 'company' });
      if (v.code !== service.company) {
        switchingCompany = v.code;
        lineState.reset();
        await service.connect({ company: v.code });
      }
    },
  });
  const requesterInput = h('input', { class: 'input', id: 'f-requester', readOnly: true, tabIndex: -1, 'data-testid': 'requester' });
  const poDateInput = h('input', { class: 'input', id: 'f-poDate', readOnly: true, tabIndex: -1, 'data-testid': 'poDate' });

  // The nature the lines' codes were filled under, kept while the nature is cleared (1.93.1).
  let filledNature = draft.nature?.code || null;
  async function onNatureChosen(v, { silent } = {}) {
    if (!silent) commit((d) => { d.nature = v; }, { touch: 'nature' });
    if (!v) return;
    const prev = filledNature;
    filledNature = v.code;
    store.rememberValue('nature', v, draft.department?.code || '');
    if (prev && prev !== v.code && draft.lines.some((l) => l.category || l.subcategory || l.item)) {
      commit((d) => { d.lines.forEach((l) => Object.assign(l, { category: null, subcategory: null, item: null })); });
      lineCards.forEach((c) => { c.categoryCb.setValue(null); c.subcategoryCb.setValue(null); c.itemCb.setValue(null); });
    }
    lineCards.forEach((c) => c.resetCaches());
    try {
      const info = await service.natureDetails(v.code);
      if (draft.nature?.code === v.code) commit((d) => { d.nature = { ...d.nature, label: info.label || d.nature.label, manualReceipt: info.manualReceipt }; }, { auto: true });
    } catch { /* optional info */ }
    ensureLines();
  }

  // ----- lines -----
  const lineNote = h('div', { 'data-testid': 'line-lookups-note' });
  const allowCustom = () => lineState.status === 'unavailable';
  const linesBox = h('div', { class: 'line-cards', 'data-testid': 'line-cards' });
  const addLineBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'add-line', onclick: () => addLine() }, icon('plus', { size: 16 }), t('np.addLine'));
  const maxLinesNote = h('span', { class: 'muted', style: { fontSize: '12px' } });
  let lineCards = [];

  function buildLineCard(i) {
    const L = () => draft.lines[i];
    const key = (f) => `lines.${i}.${f}`;
    const categoryCb = createCombobox({
      testId: tid('category', i), leadingIcon: 'layers', value: L().category, minChars: 0, allowCustomCode: allowCustom,
      loadAll: () => lineList(() => service.searchCategories(draft.nature.code, '')),
      recent: () => store.recentValues('category', draft.nature?.code || ''),
      onChange: (v) => {
        commit((d) => { Object.assign(d.lines[i], { category: v, subcategory: null, item: null }); }, { touch: key('category') });
        subcategoryCb.setValue(null); itemCb.setValue(null);
        subcategoryCb.resetCache(); itemCb.resetCache();
        if (v) store.rememberValue('category', v, draft.nature?.code || '');
      },
    });
    const subcategoryCb = createCombobox({
      testId: tid('subcategory', i), leadingIcon: 'layers', value: L().subcategory, minChars: 0, allowCustomCode: allowCustom,
      loadAll: () => lineList(() => service.searchSubcategories(draft.nature.code, L().category?.code, '')),
      recent: () => store.recentValues('subcategory', L().category?.code || ''),
      onChange: (v) => {
        commit((d) => { Object.assign(d.lines[i], { subcategory: v, item: null }); }, { touch: key('subcategory') });
        itemCb.setValue(null); itemCb.resetCache();
        if (v) store.rememberValue('subcategory', v, L().category?.code || '');
      },
    });
    const itemCb = createCombobox({
      testId: tid('item', i), leadingIcon: 'package', value: L().item, minChars: 0, allowCustomCode: allowCustom,
      loadAll: () => lineList(() => service.searchItems(draft.nature.code, L().category?.code, L().subcategory?.code, '')),
      recent: () => store.recentValues('item', L().subcategory?.code || ''),
      searchText: (it) => guideSearchText(guideEntry(articleGuide(), it.code)),
      decorate: (it, q) => guideOption(guideEntry(articleGuide(), it.code), q),
      onChange: (v) => {
        commit((d) => { d.lines[i].item = v; }, { touch: key('item') });
        if (v) store.rememberValue('item', v, L().subcategory?.code || '');
      },
    });
    // External reference: [budget year -] name. The year (one line per budget year) is chosen beside the name; the name
    // is the item's until the user writes their own. Emptied, or written back to the item's, it is automatic again.
    const autoName = () => {
      const l = L();
      return lineReference({ ...l, reference: null }, draft).slice(referencePrefix(l, draft).length);
    };
    const yearList = pickList({
      id: `f-${tid('budget-year', i)}`, testId: tid('budget-year', i), cls: 'ref-year', label: t('f.budgetYear'), attrs: { 'data-tip': t('tip.budgetYear') },
      onChange: (v) => commit((d) => { d.lines[i].budgetYear = v; }, { touch: key('budgetYear') }),
    });
    let yearsShown = '';
    const yearDash = h('span', { class: 'ref-dash', 'aria-hidden': 'true' }, '-');
    const refInput = h('input', {
      class: 'input', id: `f-${tid('reference', i)}`, maxLength: LIMITS.reference + 20, autocomplete: 'off', spellcheck: 'false',
      placeholder: t('f.reference.ph'), 'data-testid': tid('reference', i),
    });
    refInput.addEventListener('input', () => {
      const typed = refInput.value;
      commit((d) => { d.lines[i].reference = typed.trim() && typed.trim() !== autoName() ? typed : null; });
    });
    refInput.addEventListener('blur', () => { touched.add(key('reference')); refresh(); });
    // The budget line's ID in the reference (1.93, Budgets), where PO Boost finds it once the PO is created: before the name
    // written there, or in place of the ID it already held. Emptied, the ID leaves with it.
    const budgetCb = budgetLinePicker(ctx, {
      testId: tid('budget-line', i),
      onChange: (line) => {
        const next = referenceWithLine(ownReference(L()) || autoName(), ctx.budgets.engine.byKey, line).slice(0, Math.max(line?.id.length || 0, nameRoom(L(), draft))).trim();
        commit((d) => { d.lines[i].reference = next && next !== autoName() ? next : null; }, { touch: key('reference') });
      },
    });
    const budgetBox = h('div', { class: 'field np-budget span-2', 'data-testid': tid('budget-box', i), hidden: true }, h('span', { class: 'label' }, t('bb.np.label')), budgetCb.el, h('div', { class: 'help' }, t('bb.np.help')));
    let budgetShown = '';
    const refBox = h('div', { class: 'ref-box' }, yearList.el, yearDash, refInput);
    const refHelp = h('span', { 'data-testid': tid('reference-help', i) });
    const yearErr = h('div', { class: 'error', hidden: true });
    const refAuto = h('span', { class: 'ref-auto', 'data-testid': tid('reference-auto', i) }, icon('sparkles', { size: 12 }), t('f.reference.auto'));
    const refReset = h('button', {
      type: 'button', class: 'link-btn', 'data-testid': tid('reference-reset', i), title: t('f.reference.resetTitle'),
      onclick: () => {
        commit((d) => { d.lines[i].reference = null; }, { touch: key('reference') });
        refInput.focus();
      },
    }, t('f.reference.reset'));
    const refCounter = h('span', { class: 'counter' });
    const descInput = textInput({ value: L().description, max: LIMITS.lineDescription, testId: tid('lineDescription', i), fieldKey: key('description'), onInput: (v) => commit((d) => { d.lines[i].description = v; }) });
    const copyDescBtn = h('button', {
      type: 'button', class: 'link-btn', 'data-testid': tid('copy-description', i),
      onclick: () => {
        descInput.value = draft.description;
        descInput.dispatchEvent(new Event('input'));
        touched.add(key('description'));
        refresh();
      },
    }, t('f.lineDescription.copy'));
    const qtyInput = numberInput({ value: L().quantity, testId: tid('quantity', i), fieldKey: key('quantity'), decimals: 3, onValue: (v) => commit((d) => { d.lines[i].quantity = v; }) });
    const unitCb = createCombobox({
      testId: tid('unit', i), leadingIcon: 'clock', value: L().unit, minChars: 0, allowCustomCode: allowCustom,
      loadAll: () => lineList(() => service.listUnits(draft.nature.code)),
      recent: () => store.recentValues('unit'),
      onChange: (v) => { commit((d) => { d.lines[i].unit = v; }, { touch: key('unit') }); if (v) store.rememberValue('unit', v); },
    });
    const priceInput = numberInput({ value: L().unitPrice, testId: tid('unitPrice', i), fieldKey: key('unitPrice'), decimals: 2, affix: '€', onValue: (v) => commit((d) => { d.lines[i].unitPrice = v; }) });
    const totalEl = h('div', { class: 'input', style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', fontWeight: '700', background: 'var(--surface-2)' }, 'data-testid': tid('line-total', i) });
    // The chosen article's budget heading (1.88), and the guide to open.
    const itemNote = h('div', { class: 'ag-slot', 'data-testid': tid('item-guide', i), hidden: true });
    const guideBtn = guideButton(openGuide, { testId: tid('ag-open', i), cls: 'link-btn ag-link' });
    let noteFor = null;
    const removeBtn = h('button', {
      type: 'button', class: 'btn ghost sm', 'data-testid': tid('remove-line', i), 'aria-label': t('np.removeLine', { n: i + 1 }), title: t('np.removeLine', { n: i + 1 }),
      onclick: () => removeLine(i),
    }, icon('trash', { size: 14 }));
    const yearChip = h('span', { class: 'chip line-year', 'data-testid': tid('line-year', i) });
    const head = h('div', { class: 'line-head' }, h('h3', null, t('np.line', { n: i + 1 }), yearChip), removeBtn);
    const el = h('div', { class: 'line-card', 'data-line': String(i) }, head,
      h('div', { class: 'grid-2' },
        field(key('category'), { label: t('f.category'), tip: t('tip.category'), control: categoryCb.el }),
        field(key('subcategory'), { label: t('f.subcategory'), tip: t('tip.subcategory'), control: subcategoryCb.el }),
        field(key('item'), { label: t('f.item'), tip: t('tip.item'), control: h('div', { class: 'stack ag-item' }, itemCb.el, itemNote), action: guideBtn, cls: 'span-2' }),
        field(key('reference'), {
          label: t('f.reference'), tip: t('tip.reference', { year: currentYear() }), control: h('div', { class: 'stack', style: { gap: '6px' } }, refBox, yearErr),
          input: refInput, help: refHelp, action: h('span', { class: 'ref-state' }, refAuto, refReset), counter: refCounter, cls: 'span-2',
        }),
        budgetBox,
        field(key('description'), { label: t('f.lineDescription'), tip: t('tip.lineDescription'), control: descInput, action: copyDescBtn, counter: counterFor(descInput, LIMITS.lineDescription), cls: 'span-2' }),
        field(key('quantity'), { label: t('f.quantity'), tip: t('tip.quantity'), control: qtyInput }),
        field(key('unit'), { label: t('f.unit'), tip: t('tip.unit'), control: unitCb.el }),
        field(key('unitPrice'), { label: t('f.unitPrice'), tip: t('tip.unitPrice'), control: priceInput }),
        field(key('total'), { label: t('f.lineTotal'), tip: t('tip.lineTotal'), control: totalEl })));
    fields[key('budgetYear')] = { el: refBox, err: yearErr, focus: () => yearList.focus() };
    return {
      el, categoryCb, subcategoryCb, itemCb, unitCb, descInput,
      resetCaches() { [categoryCb, subcategoryCb, itemCb, unitCb].forEach((c) => c.resetCache()); },
      refresh() {
        const l = L();
        if (!l) return;
        subcategoryCb.setDisabled(locked() || !l.category);
        itemCb.setDisabled(locked() || !l.subcategory);
        [categoryCb, unitCb].forEach((c) => c.setDisabled(locked() || !draft.nature));
        // An empty list that cannot be opened yet says what comes first (1.35).
        const hint = (cb, ph, waiting) => cb.el.querySelector('input')?.setAttribute('placeholder', t(waiting || ph));
        const needs = !draft.nature ? 'f.needsNature' : null;
        hint(categoryCb, 'f.category.ph', needs);
        hint(unitCb, 'f.unit.ph', needs);
        hint(subcategoryCb, 'f.subcategory.ph', needs || (!l.category ? 'f.needsCategory' : null));
        hint(itemCb, 'f.item.ph', needs || (!l.subcategory ? 'f.needsSubcategory' : null));
        totalEl.textContent = displayMoney(lineTotal(l.quantity, l.unitPrice), lang);
        const g = articleGuide();
        guideBtn.hidden = !g;
        const entry = guideEntry(g, l.item?.code);
        if (entry !== noteFor) {
          noteFor = entry;
          itemNote.replaceChildren(...[guideNote(entry, { testId: tid('ag-note', i) })].filter(Boolean));
          itemNote.hidden = !entry;
        }
        // The reference follows the item, the reason for several lines and the line's budget year; never what the user
        // is typing.
        const byYear = splitByYear(draft);
        yearList.el.hidden = !byYear;
        yearDash.hidden = !byYear;
        yearChip.hidden = !byYear;
        if (byYear) {
          const year = Number(currentYear());
          const chosen = Number(l.budgetYear) || year;
          const years = [];
          for (let y = Math.min(year - 1, chosen); y <= Math.max(year + 5, chosen); y++) years.push(String(y));
          if (years.join() !== yearsShown) {
            yearsShown = years.join();
            yearList.setOptions(years.map((y) => ({ value: y, label: y })));
          }
          if (yearList.value !== String(chosen)) yearList.value = String(chosen);
          yearChip.replaceChildren(icon('calendar', { size: 12 }), t('np.budget', { year: String(chosen) }));
        }
        if (yearList.disabled !== !!locked()) yearList.disabled = !!locked();
        const own = !!ownReference(l);
        if (document.activeElement !== refInput) refInput.value = ownReference(l) ?? autoName();
        budgetBox.hidden = !ctx.budgets.active;
        if (ctx.budgets.active) {
          const line = knownIdsIn(ownReference(l) || autoName(), ctx.budgets.engine.byKey)[0];
          const shown = line ? `${line.id}\u0001${line.name}` : '';
          if (shown !== budgetShown) { budgetShown = shown; budgetCb.setValue(line ? lineValue(line) : null); }
          budgetCb.setDisabled(locked());
        }
        refAuto.hidden = own || !refInput.value;
        refReset.hidden = !own;
        const full = referencePrefix(l, draft).length + refInput.value.trim().length;
        refCounter.textContent = t('f.chars', { n: full, max: LIMITS.reference });
        refCounter.classList.toggle('over', full > LIMITS.reference);
        const several = draft.lines.length > 1;
        refHelp.textContent = !several ? '' : !draft.linesSplit ? t('f.reference.helpChoose') : byYear ? t('f.reference.helpYear') : t('f.reference.helpResource');
        refHelp.parentElement.hidden = !refHelp.textContent;
        removeBtn.hidden = draft.lines.length < 2;
        removeBtn.disabled = !!locked();
      },
    };
  }

  // ----- several lines: why? -----
  // Asked as soon as the PO has a second line: the answer decides how the lines are named on the PO.
  const splitErr = h('div', { class: 'error', hidden: true });
  const splitOption = (value, iconName, title, text) => {
    const input = h('input', { type: 'radio', name: 'lines-split', value, 'data-testid': `lines-split-${value}`, onchange: () => chooseSplit(value) });
    const el = h('label', { class: 'split-option', 'data-value': value }, input,
      h('span', { class: 'split-icon' }, icon(iconName, { size: 18 })),
      h('span', { class: 'split-text' }, h('b', null, title), h('span', null, text)));
    return { el, input };
  };
  const year = currentYear();
  const splitOptions = [
    splitOption('year', 'calendar', t('np.split.year'), t('np.split.yearText', { year, next: String(Number(year) + 1) })),
    splitOption('resource', 'user', t('np.split.resource'), t('np.split.resourceText')),
  ];
  const splitHint = h('p', { class: 'split-hint' });
  const splitBox = h('fieldset', { class: 'split-choice', 'data-testid': 'lines-split', hidden: true },
    h('legend', null, t('np.split.title')), splitHint, h('div', { class: 'split-options' }, ...splitOptions.map((o) => o.el)), splitErr);
  fields.linesSplit = { el: splitBox, err: splitErr, focus: () => (splitOptions.find((o) => o.input.checked) || splitOptions[0]).input.focus() };

  function chooseSplit(value) {
    if (locked()) return;
    commit((d) => {
      d.linesSplit = value;
      if (value === 'year') d.lines = withBudgetYears(d.lines);
    }, { touch: 'linesSplit' });
  }

  function renderSplit() {
    const several = draft.lines.length > 1;
    splitBox.hidden = !several;
    splitBox.classList.toggle('todo', several && !draft.linesSplit);
    for (const o of splitOptions) {
      o.input.checked = draft.linesSplit === o.input.value;
      o.el.classList.toggle('on', o.input.checked);
    }
    splitHint.textContent = t(draft.linesSplit ? 'np.split.hintChosen' : 'np.split.hint');
  }

  function renderLines() {
    for (const k of Object.keys(fields)) if (k.startsWith('lines.')) delete fields[k];
    lineCards = draft.lines.map((_, i) => buildLineCard(i));
    clear(linesBox).append(...lineCards.map((c) => c.el));
    refresh();
  }

  // A new line starts with the classification of the line above (often the same kind of purchase), and the budget
  // year after its own when the lines are one per budget year. A second line first asks why the PO has several.
  function addLine() {
    if (locked() || draft.lines.length >= LIMITS.maxLines) return;
    const prev = draft.lines[draft.lines.length - 1] || {};
    const copy = (v) => (v ? { ...v } : null);
    commit((d) => {
      d.lines.push({ ...newLine(), category: copy(prev.category), subcategory: copy(prev.subcategory), item: copy(prev.item), unit: copy(prev.unit) });
      if (d.linesSplit === 'year') d.lines = withBudgetYears(d.lines);
    });
    renderLines();
    if (!draft.linesSplit) {
      splitBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      splitBox.querySelector('input')?.focus({ preventScroll: true });
    } else lineCards.at(-1)?.descInput.focus();
  }

  async function removeLine(i) {
    if (locked() || draft.lines.length < 2) return;
    const l = draft.lines[i];
    const used = l.category || (l.description || '').trim() || l.quantity != null || l.unitPrice != null;
    if (used && !(await confirmDialog({ title: t('np.removeLine', { n: i + 1 }), text: t('np.removeLineConfirm'), confirmLabel: t('or.delete'), danger: true }))) return;
    commit((d) => { d.lines.splice(i, 1); });
    for (const k of [...touched]) if (k.startsWith('lines.')) touched.delete(k);
    renderLines();
  }

  // Live lists when a lines session exists; otherwise the service offers the last lists seen in Talentia.
  async function lineList(load) {
    return (await ensureLines()) || lineState.status === 'unavailable' ? load() : { items: [], unavailable: true };
  }

  async function ensureLines() {
    const nature = draft.nature?.code;
    if (!nature || !isConnected()) return false;
    if (service.company !== draft.company) return false;
    return lineState.ensure(nature);
  }

  function renderLineNote() {
    clear(lineNote);
    if (lineState.status === 'loading') lineNote.append(h('div', { class: 'banner info np-lines-wait' }, h('span', { class: 'spinner' }), h('div', { class: 'grow' }, t('np.lineLookupsLoading'))));
    if (lineState.status === 'unavailable') lineNote.append(h('div', { class: 'banner warn' }, icon('info'), h('div', { class: 'grow' }, t('np.lineLookupsUnavailable', { nature: draft.nature?.code || '' }))));
  }

  // ----- summary -----
  const sumRows = h('div');
  const totalValue = h('div', { class: 'v', 'data-testid': 'summary-total' });
  const checklist = h('ul', { class: 'checklist', 'data-testid': 'checklist' });
  const reviewBtn = h('button', { type: 'button', class: 'btn primary lg block', 'data-testid': 'review-button', onclick: busyClick(review) }, icon('send', { size: 18 }), t('sum.review'));
  const sumNote = h('div', { class: 'note', 'data-testid': 'summary-note' });
  const summary = h('aside', { class: 'card summary', 'aria-label': t('sum.title') },
    h('div', { class: 'section' }, h('h3', null, t('sum.title')), sumRows,
      h('div', { class: 'total-box' }, h('div', { class: 'k' }, t('sum.total')), totalValue),
      h('div', { style: { height: '10px' } }), reviewBtn, sumNote),
    h('div', { class: 'section' }, checklist));

  // ----- layout -----
  const sections = {
    supplier: h('section', { class: 'section', 'data-step': 'supplier' },
      h('div', { class: 'section-head' }, h('span', { class: 'badge-num' }, '1'), h('div', null, h('h2', null, t('np.sec.supplier')), h('p', null, t('np.sec.supplier.hint')))),
      h('div', { class: 'stack' }, field('supplier', { label: t('f.supplier'), tip: t('tip.supplier'), control: supplierCb.el }), addressBox, likeBox)),
    order: h('section', { class: 'section', 'data-step': 'order' },
      h('div', { class: 'section-head' }, h('span', { class: 'badge-num' }, '2'), h('div', null, h('h2', null, t('np.sec.order')), h('p', null, t('np.sec.order.hint')))),
      h('div', { class: 'grid-2' },
        field('description', { label: t('f.description'), tip: t('tip.description'), help: t('f.description.help'), control: descInput, counter: counterFor(descInput, LIMITS.description), cls: 'span-2' }),
        h('div', { class: 'stack', style: { gap: '8px' } }, field('department', { label: t('f.department'), tip: t('tip.department'), control: departmentCb.el }), axesBox),
        h('div', { class: 'stack', style: { gap: '8px' } }, field('nature', { label: t('f.nature'), tip: t('tip.nature'), control: natureCb.el }), natureInfo),
        field('realizationDate', { label: t('f.realizationDate'), tip: t('tip.realizationDate'), help: t('f.realizationDate.help'), control: dateInput }),
        field('company', { label: t('f.company'), tip: t('tip.company'), control: companyCb.el }),
        field('headerNote', { label: t('f.headerNote'), tip: t('tip.headerNote'), optional: true, help: t('f.headerNote.help'), control: noteInput, counter: counterFor(noteInput, LIMITS.headerNote), cls: 'span-2' }),
        field('files', { label: t('np.files'), tip: t('tip.files'), optional: true, help: t('np.filesHelp'), control: filesBox, input: filesAddBtn, cls: 'span-2' }),
        field('requester', { label: t('f.requester'), tip: t('tip.requester'), control: requesterInput }),
        field('poDate', { label: t('f.poDate'), tip: t('tip.poDate'), control: poDateInput }))),
    lines: h('section', { class: 'section', 'data-step': 'lines' },
      h('div', { class: 'section-head' }, h('span', { class: 'badge-num' }, '3'), h('div', null, h('h2', null, t('np.sec.line')), h('p', null, t('np.sec.line.hint')))),
      lineNote,
      splitBox,
      linesBox,
      h('div', { class: 'add-line-row' }, addLineBtn, maxLinesNote),
      h('p', { class: 'muted', style: { margin: '16px 0 0', fontSize: '12px', display: 'flex', gap: '6px', alignItems: 'center' } }, icon('info', { size: 14 }), t('np.oneLineNote'))),
  };
  // Guided: what the step is for, above it; Back and Next below it (Ctrl+Enter, ⌘+Enter on a Mac, goes on too).
  const guide = h('div', { class: 'wz-guide', 'data-testid': 'wizard-guide', hidden: true });
  const keys = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘ Enter' : 'Ctrl + Enter';
  const backBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'wizard-back', onclick: () => back() }, icon('arrowLeft', { size: 16 }), t('wz.back'));
  const nextBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'wizard-next', 'data-to': 'supplier', onclick: busyClick(() => next()) },
    t('wz.next', { step: t('wz.step.supplier') }), icon('arrowRight', { size: 16 }));
  const stepLeft = h('span', { class: 'wz-left', 'data-testid': 'wizard-left', 'aria-live': 'polite' });
  const wzNav = h('div', { class: 'wz-nav', 'data-testid': 'wizard-nav', hidden: true },
    backBtn, h('span', { class: 'grow wz-mid' }, stepLeft, h('span', { class: 'wz-keys' }, h('kbd', null, keys), ' ', t('wz.keysText'))), nextBtn);
  const fieldset = h('fieldset', { style: { border: 0, margin: 0, padding: 0, minWidth: 0 } },
    h('div', { class: 'card' }, guide, sections.supplier, sections.order, sections.lines, wzNav));
  const stepItems = ['start', ...STEPS, 'send'].map((id, n) => {
    const num = h('span', { class: 'wz-num', 'aria-hidden': 'true' });
    const sr = h('span', { class: 'sr-only' });
    const badge = h('span', { class: 'wz-badge', 'data-testid': `wizard-left-${id}`, hidden: true });
    const btn = h('button', { type: 'button', 'data-testid': `wizard-step-${id}`, onclick: busyClick(() => (id === 'send' ? review() : setStep(id))) },
      num, h('span', { class: 'wz-label' }, t(`wz.step.${id}`)), sr, badge);
    return { id, n, btn, num, sr, badge, mark: null, li: h('li', { class: 'wz-step', 'data-step': id }, btn) };
  });
  const stepper = h('ol', { class: 'wz-steps', 'aria-label': t('wz.steps'), 'data-testid': 'wizard-steps', hidden: true }, ...stepItems.map((it) => it.li));
  const startBox = h('div', { 'data-testid': 'np-start', hidden: true });
  const grid = h('div', { class: 'np-grid' }, fieldset, summary);

  root.append(head, banners, stepper, startBox, grid);
  if (guided) {
    const asked = ctx.routeParams?.get('step');
    step = isStep(asked) ? asked : landingStep(draft, blockingIssues(validateDraft(draft)));
    visited.add(step);
    history.replaceState(null, '', hrefOf('new', { step }));
  }
  renderLines();

  attachMenu(startFromBtn, (close) => buildStartFromMenu(close));

  // ----- refresh -----
  function refresh() {
    if (destroyed) return;
    const issues = validateDraft(draft);
    const blocking = blockingIssues(issues);
    // A copy whose fields were chosen: what is missing shows at once, without waiting for the field to be left.
    const asks = !!draft.copiedFrom?.chosen;
    for (const [key, f] of Object.entries(fields)) {
      const issue = issues.find((i) => i.field === key);
      // Guidance on naming lines shows at once; other messages once the field was left, or on review.
      const visible = issue && (showAll || touched.has(key) || issue.always || (asks && MISSING.has(issue.code)));
      f.el.classList.toggle('invalid', !!(visible && issue.severity !== 'warning'));
      f.err.hidden = !visible;
      f.err.className = issue?.severity === 'warning' ? 'warn' : 'error';
      if (visible) clear(f.err).append(icon(issue.severity === 'warning' ? 'info' : 'alert', { size: 13 }), t(issue.code, issue.params));
    }

    // derived blocks
    clear(addressBox);
    const det = draft.supplier?.details;
    if (det) {
      addressBox.append(h('div', { class: 'address-card' }, icon('building'),
        h('div', null, h('div', { class: 'name' }, det.name || draft.supplier.label),
          h('div', { class: 'lines' }, [...(det.address || []), [det.postalCode, det.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')),
          det.type ? h('div', { class: 'help' }, `${t('f.supplier')} · ${det.type}`) : null)));
    }
    clear(axesBox).append(...(draft.department?.axes || []).map((a) => h('span', { class: 'chip', title: t('f.analytics') }, h('b', null, a.code), a.label)));
    clear(natureInfo);
    if (draft.nature?.manualReceipt != null) {
      natureInfo.append(h('span', { class: `chip ${draft.nature.manualReceipt ? 'ok' : ''}` }, icon(draft.nature.manualReceipt ? 'truck' : 'zap', { size: 13 }), t(draft.nature.manualReceipt ? 'f.manualReceiptYes' : 'f.manualReceiptNo')),
        // What the nature means for receipts (1.78): received by hand each month, or automatically on the invoice.
        h('p', { class: 'help np-receipt-mode', 'data-testid': 'np-receipt-mode', 'data-mode': draft.nature.manualReceipt ? 'manual' : 'auto' },
          t(draft.nature.manualReceipt ? 'np.receiptManual' : 'np.receiptAuto')));
    }
    natureCb.setDisabled(locked() || !draft.department);
    natureCb.el.querySelector('input')?.setAttribute('placeholder', draft.department ? t('f.nature.ph') : t('f.nature.needsDepartment'));
    renderSplit();
    lineCards.forEach((c) => c.refresh());
    addLineBtn.disabled = !!locked() || draft.lines.length >= LIMITS.maxLines;
    maxLinesNote.textContent = draft.lines.length >= LIMITS.maxLines ? t('np.maxLines', { max: LIMITS.maxLines }) : '';
    const st = service.state;
    requesterInput.value = st.requesterLabel ? `${st.requesterLabel} (${st.requester})` : '—';
    poDateInput.value = displayDate(service.poDate, lang);

    // summary
    const total = draftTotal(draft);
    totalValue.textContent = displayMoney(total, lang);
    const rows = [
      [t('f.supplier'), draft.supplier?.label],
      [t('f.department'), draft.department?.label],
      [t('f.nature'), draft.nature?.label],
      ...(pendingFiles().length ? [[t('np.filesSum'), pendingFiles().map((f) => f.name).join(', ')]] : []),
      ...(draft.lines.length === 1
        ? [[t('f.item'), draft.lines[0].item?.label],
          [t('f.quantity'), draft.lines[0].quantity != null && draft.lines[0].unitPrice != null ? `${displayNumber(draft.lines[0].quantity, lang)} × ${displayMoney(draft.lines[0].unitPrice, lang)}` : null]]
        : draft.lines.map((l, i) => [t('np.line', { n: i + 1 }), l.quantity != null && l.unitPrice != null ? displayMoney(lineTotal(l.quantity, l.unitPrice), lang) : l.item?.label])),
    ];
    clear(sumRows).append(...rows.map(([k, v]) => h('div', { class: 'sum-row' }, h('span', { class: 'k' }, k), h('span', { class: 'v', title: v || '' }, v || '—'))));
    // One entry per line field for a single line; one entry per line otherwise.
    const checks = [...HEADER_CHECKS.map(([key, label]) => ({ keys: [key], label: t(label) })),
      ...(draft.lines.length === 1
        ? LINE_CHECKS.map(([f, label]) => ({ keys: [`lines.0.${f}`], label: t(label) }))
        : [{ keys: ['linesSplit'], label: t('np.split.check') },
          ...draft.lines.map((_, i) => ({ keys: [...LINE_CHECKS.map(([f]) => `lines.${i}.${f}`), `lines.${i}.budgetYear`], label: t('np.line', { n: i + 1 }) }))])];
    clear(checklist).append(...checks.map(({ keys, label }) => {
      const issue = blocking.find((i) => keys.includes(i.field));
      return h('li', { class: issue ? 'todo' : 'done' }, icon(issue ? 'clock' : 'check', { size: 14 }),
        h('button', { type: 'button', onclick: () => goToField(issue?.field || keys[0]) }, label));
    }));
    const canSend = !blocking.length && isConnected() && !locked() && service.company === draft.company;
    reviewBtn.disabled = !canSend || ctx.sending;
    // Why the button above is off (1.98): what is left to fill in, then the session.
    const why = blocking.length ? tn('sum.left', blocking.length) : isConnected() ? '' : t('sum.connectFirst');
    clear(sumNote).append(icon(why ? 'info' : 'lock', { size: 13 }), why || t('sum.notSent'));
    fieldset.disabled = !!locked();
    renderBanners();
    renderWizard(blocking, canSend);
    updateLike();
    renderFiles();
  }

  // ----- guided -----
  // A sent draft (locked) shows on one page: nothing is left to fill in.
  function guidedNow() {
    return guided && step != null && !locked();
  }

  function renderWizard(blocking, canSend) {
    const on = guidedNow();
    const atStart = on && step === 'start';
    for (const el of [stepper, guide, wzNav]) el.hidden = !on;
    startBox.hidden = !atStart;
    grid.hidden = atStart;
    grid.classList.toggle('guided', on);
    for (const [id, el] of Object.entries(sections)) el.hidden = on && id !== step;
    if (templateBtn) templateBtn.hidden = atStart;
    clearBtn.hidden = atStart && isEmptyDraft(draft);
    subtitle.textContent = atStart ? t('ns.title') : t('np.subtitle');
    if (!on) {
      startView?.destroy();
      startView = null;
      clear(startBox);
      return;
    }
    if (atStart && !startView) {
      startView = startScreen(ctx, { current: draft, onBlank: startBlank, onContinue: () => setStep(landingAfterStart()), onStarted: () => ctx.navigate('new') });
      clear(startBox).append(startView.el);
    } else if (!atStart && startView) {
      startView.destroy();
      startView = null;
      clear(startBox);
    }
    const counts = stepCounts(blocking);
    // Updated in place: a click on a step while lookups answer is never lost to a redraw.
    for (const it of stepItems) {
      const { id } = it;
      const done = id === 'start' ? !isEmptyDraft(draft) : id === 'send' ? false : !counts[id];
      const left = STEPS.includes(id) && counts[id] && id !== step && (visited.has(id) || showAll || draft.copiedFrom?.chosen) ? counts[id] : 0;
      it.li.dataset.state = id === step ? 'current' : done ? 'done' : left ? 'todo' : 'upcoming';
      if (id === step) it.btn.setAttribute('aria-current', 'step');
      else it.btn.removeAttribute('aria-current');
      it.btn.disabled = id === 'send' && !blocking.length && !canSend;
      const mark = done && id !== step ? 'done' : id === 'send' ? 'send' : 'number';
      if (it.mark !== mark) {
        it.mark = mark;
        it.num.replaceChildren(mark === 'done' ? icon('check', { size: 13 }) : mark === 'send' ? icon('send', { size: 12 }) : id === 'start' ? icon('plus', { size: 13 }) : String(it.n));
      }
      it.sr.textContent = mark === 'done' ? ` (${t('wz.done')})` : '';
      it.badge.hidden = !left;
      it.badge.textContent = left ? tn('wz.leftShort', left) : '';
    }
    const following = nextStep(step) || 'send';
    if (nextBtn.dataset.to !== following) {
      nextBtn.dataset.to = following;
      clear(nextBtn).append(...(following !== 'send'
        ? [t('wz.next', { step: t(`wz.step.${following}`) }), icon('arrowRight', { size: 16 })]
        : [icon('send', { size: 16 }), t('sum.review')]));
    }
    if (atStart) return;
    const n = STEPS.indexOf(step) + 1;
    guide.dataset.step = step;
    guide.replaceChildren(
      h('span', { class: 'wz-guide-num', 'aria-hidden': 'true' }, String(n)),
      h('div', { class: 'grow' },
        h('h2', null, t(`wz.step.${step}`), h('span', { class: 'wz-of' }, t('wz.progress', { n, total: STEPS.length }))),
        h('p', null, t(`wz.guide.${step}`))));
    nextBtn.dataset.ready = String(!counts[step]);
    // After the last step: the review, which first goes to what is missing; once nothing is, it needs Talentia.
    nextBtn.disabled = following === 'send' && !blocking.length && !canSend;
    const here = counts[step];
    stepLeft.textContent = here && tried.has(step) ? tn('wz.left', here) : !blocking.length ? t('wz.ready') : '';
    stepLeft.classList.toggle('ok', !blocking.length);
  }

  // Shows `id` ('start' or a step); its first field to fill in gets the focus (`focus` false: the caller focuses). Each
  // step change saves the draft at once.
  function setStep(id, { focus = true } = {}) {
    if (!guided || !isStep(id)) return;
    if (!destroyed && !locked()) ctx.flushDraft().catch(() => {});
    step = id;
    visited.add(id);
    history.replaceState(null, '', hrefOf('new', { step: id }));
    refresh();
    if (stepper.getBoundingClientRect().top < 0) stepper.scrollIntoView({ block: 'start' });
    if (focus) focusStep();
  }

  function focusStep() {
    if (!guidedNow()) return;
    if (step === 'start') {
      startView?.focus();
      return;
    }
    const first = blockingIssues(validateDraft(draft)).find((i) => stepOfField(i.field) === step && fields[i.field]);
    const key = first?.field || Object.keys(fields).find((k) => stepOfField(k) === step);
    fields[key]?.focus();
  }

  // A field of another step: that step first.
  function goToField(key) {
    if (guidedNow() && stepOfField(key) !== step) setStep(stepOfField(key), { focus: false });
    fields[key]?.focus();
  }

  // Next: on to the following step once this one is complete (else what is left is said, the first one focused); after
  // the last step, the review.
  async function next() {
    if (!guidedNow()) return undefined;
    if (step === 'start') return startBlank();
    const left = blockingIssues(validateDraft(draft)).filter((i) => stepOfField(i.field) === step);
    if (left.length) {
      tried.add(step);
      left.forEach((i) => touched.add(i.field));
      refresh();
      fields[left[0].field]?.focus();
      return undefined;
    }
    const following = nextStep(step);
    return following ? setStep(following) : review();
  }

  function back() {
    const before = previousStep(step);
    if (before) setStep(before);
  }

  // Where a draft goes on from the start: its first step with something left to do, else the last one.
  function landingAfterStart() {
    const landing = landingStep(draft, blockingIssues(validateDraft(draft)));
    return landing === 'start' ? STEPS[0] : landing;
  }

  async function startBlank() {
    if (isEmptyDraft(draft)) return setStep(STEPS[0]);
    await ctx.startNewDraft();
    return ctx.navigate('new', { step: STEPS[0] });
  }

  // Ctrl+Enter (⌘+Enter) goes on, from any field of the form.
  function onKey(e) {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || !guidedNow() || e.target.closest?.('.modal, [role="dialog"]')) return;
    e.preventDefault();
    e.stopPropagation();
    next();
  }
  root.addEventListener('keydown', onKey, true);

  function renderBanners() {
    clear(banners);
    const st = service.state.status;
    // While the sign-in window is open, the banner above the page says what is happening.
    if (['signed_out', 'expired', 'no_access', 'error'].includes(st) && !ctx.signInFlow?.state) {
      const canSignIn = st === 'signed_out' || st === 'expired';
      const text = st === 'expired' ? t('s.expiredHelp') : st === 'no_access' ? t('s.noAccessHelp') : st === 'error' ? t('s.notAnswering') : t('s.signedOutHelp');
      banners.append(h('div', { class: `banner ${st === 'no_access' || st === 'error' ? 'bad' : 'warn'}`, 'data-testid': 'session-banner' }, icon(canSignIn ? 'login' : 'alert'),
        h('div', { class: 'grow' }, h('b', null, t(`s.${st}`)), h('div', null, text)),
        canSignIn
          ? h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'banner-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 14 }), st === 'expired' ? t('s.signInAgain') : t('s.signIn'))
          : h('button', { type: 'button', class: 'btn sm', 'data-testid': 'banner-retry', onclick: busyClick(() => ctx.connect()) }, icon('refresh', { size: 14 }), t('s.retry'))));
    }
    if (isConnected() && draft.company && service.company && draft.company !== service.company) {
      banners.append(h('div', { class: 'banner warn', 'data-testid': 'company-banner' }, icon('building'),
        h('div', { class: 'grow' }, t('np.companyMismatch', { connected: service.company, draft: draft.company })),
        h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'switch-company', onclick: busyClick(() => service.connect({ company: draft.company })) }, icon('refresh', { size: 14 }), t('np.switchCompany'))));
    }
    if (locked()) {
      // "Sent" only once Talentia confirmed the PO; until then the PO needs attention and checking it comes first.
      const done = journal.phase === Phase.DONE;
      const po = journal.poNumber;
      const text = done ? t('np.sentBanner', { po: po || '—' })
        : po ? t('np.attentionBanner', { po, reason: t(`reason.${journal.reason || 'after_header'}`) }) : t('np.sentBannerUnknown');
      banners.append(h('div', { class: `banner ${done ? 'info' : 'warn'}`, 'data-testid': 'locked-banner', 'data-phase': journal.phase }, icon(done ? 'check' : 'alert'),
        h('div', { class: 'grow' }, text),
        h('button', { type: 'button', class: `btn sm${done ? '' : ' primary'}`, 'data-testid': 'locked-check', onclick: busyClick(checkStatus) }, icon('refresh', { size: 14 }), t('np.checkStatus')),
        h('button', { type: 'button', class: `btn sm${done ? ' primary' : ''}`, 'data-testid': 'locked-copy', onclick: busyClick(makeCopy) }, icon('copy', { size: 14 }), t('np.makeCopy'))));
    } else if (draft.copiedFrom) {
      // What could not be copied stays visible until the draft is sent or reset.
      const from = draft.copiedFrom;
      const missing = from.truncated ? t('np.copiedTruncated', from.truncated) : from.asRead ? t('np.copiedAsRead') : from.headerOnly ? t('np.copiedHeaderOnly') : '';
      // A renewal says the period it is for, and what to check: the description when PO Boost could not rewrite it.
      const po = /^PO (\S+)$/.exec(from.label || '')?.[1] || from.label || '—';
      const text = from.kind === 'renewal'
        ? [from.next ? t('np.renewal', { po, period: `${displayDate(from.next.start, lang)} – ${displayDate(from.next.end, lang)}` }) : t('np.renewalNoPeriod', { po }),
          t(from.text === 'updated' ? 'np.renewalUpdated' : from.text === 'kept' ? 'np.renewalKept' : 'np.renewalNone')].join(' ')
        : from.kind === 'like' ? t('np.like', { po }) : t('np.copied', { source: sourceText(from) });
      const warn = missing || (from.kind === 'renewal' && from.text === 'kept');
      banners.append(h('div', { class: `banner ${warn ? 'warn' : 'info'}`, 'data-testid': 'copied-banner', 'data-kind': from.kind }, icon(warn ? 'alert' : from.kind === 'renewal' ? 'calendar' : 'info'),
        h('div', { class: 'grow' }, text, missing ? h('div', { 'data-testid': 'copied-missing' }, h('b', null, missing)) : null)));
    }
  }

  // "Draft saved 5 min ago", or the day for a draft saved more than a day ago.
  const savedText = (ts) => (Date.now() - ts < 24 * 3600 * 1000 ? t('np.savedAgo', { when: relativeTime(ts) }) : t('np.savedOn', { when: displayDateTime(ts, lang) }));
  // Nothing filled in yet: nothing said (1.98).
  const showSaved = (d) => { savedLabel.textContent = d?.updatedAt && !isEmptyDraft(d) ? savedText(d.updatedAt) : ''; };
  ctx.onDraftSaved = () => showSaved(ctx.draft);
  // Another tab changed or deleted this draft too: what was typed here goes on as another one, not sent.
  ctx.onDraftMoved = (from, to) => {
    if (draft.id !== from) return;
    draft.id = to;
    journal = null;
    refresh();
  };
  showSaved(draft);
  const savedTicker = setInterval(() => showSaved(ctx.draft), 30000);

  let switchingCompany = null;
  ctx.onSessionChange = () => {
    if (isConnected() && !draft.company && service.company) {
      commit((d) => { d.company = service.company; }, { auto: true });
      companyCb.setValue({ code: service.company, label: service.company });
    }
    // Lookups, duplicate checks and line lists must run in the draft's company.
    if (isConnected() && draft.company && draft.company !== service.company && switchingCompany !== draft.company) {
      switchingCompany = draft.company;
      lineState.reset();
      service.connect({ company: draft.company });
      return;
    }
    refresh();
    startView?.refresh();
    if (isConnected()) {
      if (draft.nature) ensureLines();
      enrichLabels();
      labelCompany();
    }
  };

  async function labelCompany() {
    if (!draft.company) return;
    try {
      const companies = await service.listCompanies();
      const c = companies.find((x) => x.code === draft.company);
      if (c) companyCb.setValue({ code: c.code, label: c.label });
    } catch { /* the code alone is fine */ }
  }

  // Labels for codes copied from a Talentia PO.
  const enrichLabels = debounce(async () => {
    if (!isConnected()) return;
    const fix = async (getter, setter, search) => {
      const v = getter();
      if (!v?.code || (v.label && v.label !== v.code)) return;
      try {
        const res = await search(v.code);
        const hit = res.items.find((i) => i.code === v.code);
        if (hit && getter()?.code === v.code) setter({ ...v, label: hit.label });
      } catch { /* keep the code */ }
    };
    await fix(() => draft.department, (v) => { commit((d) => { d.department = v; }, { auto: true }); departmentCb.setValue(v); }, (c) => service.searchDepartments(c));
    // Each read's answer goes to the choice it was asked for only: the user may have changed or cleared it meanwhile.
    if (draft.department && !draft.department.axes) {
      const { code } = draft.department;
      try {
        const det = await service.departmentDetails(code);
        if (draft.department?.code === code) commit((d) => { d.department = { ...d.department, axes: det.axes }; }, { auto: true });
      } catch { /* optional */ }
    }
    if (draft.supplier && !draft.supplier.details) {
      const { code } = draft.supplier;
      try {
        const det = await service.supplierDetails(code);
        if (draft.supplier?.code === code) commit((d) => { d.supplier = { ...d.supplier, details: det }; }, { auto: true });
      } catch { /* optional */ }
    }
    if (draft.nature) {
      try {
        const natures = await service.listNatures(draft.department?.code);
        const n = natures.find((x) => x.code === draft.nature.code);
        if (n && draft.nature.label !== n.label) { commit((d) => { d.nature = { ...d.nature, label: n.label }; }, { auto: true }); natureCb.setValue(draft.nature); }
        if (draft.nature.manualReceipt == null) onNatureChosen(draft.nature, { silent: true });
      } catch { /* optional */ }
    }
    if (!(await ensureLines())) return;
    const nat = draft.nature.code;
    for (let i = 0; i < draft.lines.length; i++) {
      const L = () => draft.lines[i];
      const card = () => lineCards[i];
      const set = (f, v) => { if (!L()) return; commit((d) => { d.lines[i][f] = v; }, { auto: true }); card()?.[`${f}Cb`]?.setValue(v); };
      await fix(() => L()?.category, (v) => set('category', v), () => service.searchCategories(nat, ''));
      await fix(() => L()?.subcategory, (v) => set('subcategory', v), () => service.searchSubcategories(nat, L()?.category?.code, ''));
      await fix(() => L()?.item, (v) => set('item', v), () => service.searchItems(nat, L()?.category?.code, L()?.subcategory?.code, ''));
      await fix(() => L()?.unit, (v) => set('unit', v), () => service.listUnits(nat));
    }
  }, 300);

  // ----- actions -----
  async function review() {
    showAll = true;
    refresh();
    const blocking = blockingIssues(validateDraft(draft));
    if (blocking.length) {
      goToField(blocking[0].field);
      return;
    }
    await ctx.flushDraft();
    if (destroyed) return;
    openReview(ctx, draft, {
      onFinished: async (outcome) => {
        if (outcome === 'new') return rerender();
        journal = await store.journalFor(draft.id).get();
        refresh();
      },
      onUseAgain: (source) => useAsStart(source),
    });
  }

  async function saveTemplate() {
    const name = await promptDialog({ title: t('np.saveTemplate'), label: t('tp.namePrompt'), value: draft.description || '' });
    if (!name) return;
    const tpl = { id: 't_' + Date.now().toString(36), name, createdAt: Date.now(), draft: cloneAsNewDraft(draft) };
    await store.update(store.KEYS.templates, (all) => [tpl, ...all], []);
    toast(t('tp.saved'));
  }

  async function startOver() {
    // A sent draft is never deleted: it keeps its send record and stays in My purchase orders > Drafts.
    if (locked()) {
      await ctx.startNewDraft();
      return rerender();
    }
    if (!isEmptyDraft(draft) && !(await confirmDialog({ title: t('np.clear'), text: t('np.clearConfirm'), confirmLabel: t('np.clear'), danger: true }))) return undefined;
    const old = draft.id;
    // Another tab may have sent this draft while the question was open: its record then keeps it (and the draft).
    const forgotten = await store.forgetJournal(old, UNSAFE_TO_RESEND);
    await ctx.startNewDraft(null, { notifyKept: !forgotten });
    if (forgotten) await ctx.deleteDraft(old);
    return rerender();
  }

  async function makeCopy() {
    const copy = cloneAsNewDraft(draft, { copiedFrom: { kind: 'draft', label: journal?.poNumber ? `PO ${journal.poNumber}` : draft.description, ...(journal?.poNumber ? { from: { company: String(draft.company || ''), number: String(journal.poNumber) } } : {}) } });
    if (await startCarried(ctx, copy)) rerender();
  }

  async function checkStatus() {
    await checkJournalStatus(ctx, draft);
    journal = await store.journalFor(draft.id).get();
    refresh();
  }

  // From the review, once it closed: drawn again even when canceled, the draft may be a new one by now.
  async function useAsStart(source) {
    await startCarried(ctx, source);
    rerender();
  }

  // Templates, then each PO once, as in Purchase orders, then the sends Talentia does not list (views/new-po-start.js).
  async function buildStartFromMenu(close) {
    const found = await reuseSources(ctx);
    const items = [];
    const item = (source, testId) => {
      const el = menuItem({
        iconName: source.iconName, title: source.title, subtitle: source.subtitle, testId, tag: source.tag ? poBoostTag(source.tag) : null,
        onClick: async () => {
          close();
          if (await useSource(ctx, source)) rerender();
        },
      });
      if (source.tip) el.title = source.tip;
      return el;
    };
    if (found.templatesOn) {
      items.push(h('div', { class: 'combo-group' }, t('sf.templates')));
      if (!found.templates.length) items.push(h('div', { class: 'combo-msg' }, t('sf.empty')));
      found.templates.slice(0, 8).forEach((s) => items.push(item(s, 'sf-template')));
      items.push(menuItem({ iconName: 'sliders', title: t('sf.manageTemplates'), testId: 'sf-manage-templates', onClick: () => { close(); ctx.navigate('templates'); } }));
    }
    if (found.connected) {
      items.push(h('div', { class: 'combo-group' }, t('sf.talentia')));
      if (!found.orders.length) items.push(h('div', { class: 'combo-msg' }, t('sf.empty')));
      found.orders.slice(0, 10).forEach((s) => items.push(item(s, 'sf-talentia')));
    }
    if (found.showSent) {
      items.push(h('div', { class: 'combo-group' }, t(found.connected ? 'or.section.sent' : 'sf.sent')));
      if (!found.sent.length) items.push(h('div', { class: 'combo-msg' }, t('sf.empty')));
      found.sent.slice(0, 6).forEach((s) => items.push(item(s, 'sf-sent')));
    }
    return items;
  }

  function rerender() {
    ctx.rerenderRoute();
  }

  function destroy() {
    destroyed = true;
    enrichLabels.cancel();
    clearInterval(savedTicker);
    root.removeEventListener('keydown', onKey, true);
    startView?.destroy();
    if (ctx.onSessionChange) ctx.onSessionChange = null;
    ctx.onDraftSaved = null;
    ctx.onDraftMoved = null;
    ctx.onJournalChange = null;
    ctx.onOrdersChange = null;
  }

  // The start lists Talentia's POs once read, and follows the session.
  ctx.onOrdersChange = () => {
    if (destroyed) return;
    startView?.refresh();
    // Talentia's lists read (again): the latest purchase from the supplier may be another one.
    like.code = null;
    updateLike();
  };

  ctx.onJournalChange = async () => {
    if (destroyed) return;
    journal = await store.journalFor(draft.id).get();
    if (destroyed) return;
    refresh();
  };

  (async () => {
    journal = await store.journalFor(draft.id).get();
    if (journal && journal.phase === Phase.PREPARING) {
      // A send that never wrote anything (tab closed during the checks) can be forgotten,
      // unless another PO Boost tab is sending right now.
      if (await store.forgetJournal(draft.id, UNSAFE_TO_RESEND)) journal = null;
    }
    // The page left meanwhile: ctx.onSessionChange is the next page's now (1.64.1).
    if (destroyed) return;
    refresh();
    if (isConnected()) ctx.onSessionChange?.();
    // The step's first field gets the focus once the page is shown (the page itself takes it first).
    requestAnimationFrame(() => {
      if (!destroyed && [root, document.body].includes(document.activeElement)) focusStep();
    });
  })();

  return { destroy };
}
