// The setup (1.64): the organization settings PO Boost works with (lib/org-config.js), asked for at first start and
// changed from Settings & help. Two steps (1.96): the configuration link, which keeps itself up to date, with the demo
// below it and every other way folded (a file, pasted text, the addresses typed in, a backup), then what will be used. Encrypted
// settings ask for their key in between; the demo starts at once, unless it would replace an organization's settings.
// Settings may also be added on top of those in use (lib/org-merge.js). They are shown before
// they are used, never as raw text; the browser then asks to let PO Boost reach those addresses (nothing else).
import { h, icon, logo } from '../ui/dom.js';
import { openModal, toast } from '../ui/components.js';
import { t, tn, getLanguage, setLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import {
  ORG_KEY, parseOrgSettings, storedOrgSettings, exportOrgSettings, addressOf, isTalentiaCloud, isVdocCloud, orgOrigins,
  demoOrgSettings, shownLink, sameFile, settingsLinkOf,
} from '../lib/org-config.js';
import { LINK_KEY, linkItem } from '../lib/sync-link.js';
import { createAccountCheck } from '../lib/sync-account.js';
import { syncAsk, askForAccount, stepNeeded, stepButtons } from '../ui/sync-step.js';
import { MAX_SEALED_BYTES, readUserKey } from '../lib/org-envelope.js';
import { LAYERS_KEY, LINKS_KEY, BEFORE_DEMO_KEY, readContent, linksAfter, linksOf, loadedRecord, recordFor, linkOrigins } from '../lib/org-refresh.js';
import { ORG_ANEW_KEY } from '../lib/profile-sync-data.js';
import { contactShown } from '../lib/org-contact.js';
import { orgStatus } from '../lib/org-status.js';
import { INSECURE } from '../org.js';
import { patternOf } from '../lib/host-access.js';
import { orgRefresh, startLinkState, onLinkState, linkPolicy, readSettingsLink, letGoUnused, contactButton, savedHere, notSavedHere, appVersion, problemText, problemKept, accessLost, dayOf } from '../ui/org-links.js';
import { dateFormat, localeOf, displayNumber } from '../lib/format.js';
import { dayOfMonthText } from '../lib/receipt-months.js';
import { guideLabels } from '../lib/article-guide.js';
import { nameIn } from '../lib/attribute-defs.js';
import { guideButton, openArticleGuide } from '../ui/article-guide.js';
import { serviceRows, sourceLabel, sourceFailed, scopeView } from '../ui/services.js';
export { sourceLabel, problemText, LAYERS_KEY };
import { servicesOf, serviceName, serviceHost, serviceChanges, companionAlias } from '../lib/services.js';
import {
  composeOrg, addLayer, layersOf, newSource, sensitiveOrgChanges, sectionChanges, sameSettings, sourcesOfSection, followMovedServices,
} from '../lib/org-merge.js';
import { connectedServices, wantsPage } from '../lib/service-state.js';
import { PROMPTS_KEY, promptNoted, givenId, withoutLink } from '../lib/org-prompts.js';
import { fileChooser, importFromFile } from '../ui/transfer.js';

const VDOC_FIELDS = ['url', 'ordersApp', 'process', 'listBlock', 'listTitle', 'tasksBlock', 'tasksTitle', 'approvedState', 'sentState', 'mailWord'];
// Text typed in the paste field is read once it could be settings, and nothing more is typed for a moment.
const PASTE_MIN = 20;
const PASTE_WAIT_MS = 400;

// Set while the page starts again without the demo, to restore a backup: the other ways open.
const RESTORE_KEY = 'poBoost.restore';

const permissions = () => globalThis.chrome?.permissions;

// First start: the setup, on its own page; PO Boost starts once settings are saved.
export async function renderSetup() {
  const saved = await store.get(store.KEYS.settings, {}).catch(() => ({}));
  setLanguage(saved?.lang || (navigator.language?.startsWith('fr') ? 'fr' : 'en'));
  document.body.classList.add('setup-mode');
  document.documentElement.lang = getLanguage();
  // With the link IT gave, if any.
  await startLinkState();
  openSetup({ first: true });
}

// The setup's dialog. `first`: nothing to go back to (it stays until settings are saved). `current`: the settings in use
// (Settings & help), whose addresses PO Boost stops using once others are saved; with them, the review asks how the new
// ones are used (lib/org-merge.js). `candidate`: settings to show at once (Refresh now), made of `candidateLayers`, with
// what is known of their links (`candidateRecords`); `failures`: the links that could not be read again then (their last
// settings kept). `link`: one to read at once, in the click's own task. `restored` (1.96): those of a backup, to show at
// once ({ settings, layers, records }, ui/transfer.js), their links read right after they are used. `byHand` (1.95): the
// addresses of `current`, which has nothing else, to type VDoc's into.
export function openSetup({
  first = false, current = null, candidate = null, candidateLayers = null, candidateRecords = null, failures = [], onSaved = null, onKept = null, byHand = false, link = '', restored = null,
} = {}) {
  if (restored) ({ settings: candidate, layers: candidateLayers, records: candidateRecords } = restored);
  let saved = false;
  const using = current && !current.demo ? current : null;
  const m = openModal({ title: t('setup.title'), size: first ? 'lg welcome setup' : 'lg setup', dismissible: !first, testId: 'setup', onClose: () => { stopPolicy(); globalThis.chrome?.storage?.onChanged?.removeListener(watchSynced); letGo(); if (!saved) onKept?.(); } });
  let step = candidate ? 'review' : 'input';
  // What the first step shows: 'link' (and the other ways), 'manual' (the addresses typed in) or 'key'.
  let view = 'link';
  let otherOpen = first && restoreAsked();
  // A backup imported here, once the settings it held are not (or no longer) to review: what is left to do.
  let restoredNote = '';
  // Encrypted settings waiting for their key: { source, text, keyTried }.
  let waiting = null;
  // Settings read: { source, read } (read: readContent's), used as `action` says: 'replace' (alone), 'base' (instead of the
  // main ones, those added on top kept) or 'add' (on top).
  let got = null;
  let action = 'replace';
  // The settings links that follow a service to its new site (1.89.1, lib/org-merge.js followMovedServices), said in the review.
  let moved = [];
  // Settings to review, made of `layers`: with the links on the former site of a service that moved read from its new one.
  function pend(settings, layers) {
    moved = [];
    if (settings && !settings.demo && layers && using) {
      const follow = followMovedServices(layers, using, settings);
      const again = follow.moved.length ? composeOrg(follow.layers, { insecure: INSECURE }) : null;
      if (again?.settings) {
        moved = follow.moved;
        return [again.settings, follow.layers];
      }
    }
    return [settings, layers];
  }
  let [pending, pendingLayers] = pend(candidate, candidateLayers);
  let problems = [];
  let busy = false;
  let manual = null;
  if (byHand && using) {
    view = 'manual';
    manual = {
      name: using.name || '', talentiaUrl: using.talentia.url, signInName: using.talentia.signInName || '',
      vdoc: Object.fromEntries(VDOC_FIELDS.map((f) => [f, using.vdoc?.[f] || ''])), vdocOpen: true,
    };
  }
  let focused = null;
  // The layers of the settings in use (lib/org-merge.js), to add on top of.
  let currentLayers = using ? layersOf(using, null) : [];
  const layersRead = using
    ? globalThis.chrome.storage.local.get(LAYERS_KEY).then((v) => { currentLayers = layersOf(using, v?.[LAYERS_KEY]); }, () => {})
    : Promise.resolve();

  // What the demo took the place of, to go back to.
  let beforeDemo = null;
  if (current?.demo) {
    globalThis.chrome.storage.local.get(BEFORE_DEMO_KEY).then((v) => {
      if (!storedOrgSettings(v?.[BEFORE_DEMO_KEY]?.[ORG_KEY] ?? null, { insecure: INSECURE })) return;
      beforeDemo = v[BEFORE_DEMO_KEY];
      if (step === 'input' && view === 'link' && !busy) draw();
    }, () => {});
  }

  // Settings not used (Back from their review, or the dialog closed) leave only the sites of those in use reachable (1.64.1).
  const letGo = () => letGoUnused(current);

  const fileInput = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': 'setup-file-input',
    onchange: () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) loadFile(f); },
  });
  const backup = fileChooser({ testId: 'setup-restore-input', onFile: restore });
  const urlInput = h('input', {
    type: 'url', class: 'input setup-link-input', id: 'setup-url', placeholder: 'https://', autocomplete: 'url', spellcheck: 'false', 'data-testid': 'setup-url',
    'aria-describedby': 'setup-url-help', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); loadUrl(); } },
  });
  // Never kept nor filled in by the browser: the key opens every settings file of the organization.
  const keyInput = h('textarea', {
    class: 'input setup-key-input', id: 'setup-key', rows: 3, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-testid': 'setup-key', 'aria-describedby': 'setup-key-help',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); openWithKey(); } },
  });

  // The link IT gave (lib/org-policy.js), filled in for who is not set up yet; the browser may know it a moment later.
  const given = () => !using && linkPolicy().given;
  const fillGiven = () => { if (!urlInput.value && given()) urlInput.value = given(); };
  const stopPolicy = onLinkState(() => {
    if (urlInput.value || !given()) return;
    fillGiven();
    if (step === 'input' && view === 'link' && !busy) draw();
  });
  fillGiven();

  const STEPS = ['input', 'review'];

  function draw() {
    m.setTitle(step === 'review' && !pending.demo ? t('setup.review.title') : t('setup.title'));
    const body = step === 'review' ? review() : view === 'manual' ? manualForm() : view === 'key' ? keyPane() : linkPane();
    m.setContent(h('div', { class: 'wl setup-body', 'data-step': step, 'data-view': view, 'data-action': action }, top(), steps(), problemsBox(), body, fileInput, backup.input));
    // Each new screen: its heading has the focus (read first by a screen reader), or its only field; a redraw keeps it.
    const now = `${step} ${view}`;
    if (focused !== now) {
      focused = now;
      queueMicrotask(() => (now === 'input link' ? urlInput : now === 'input key' ? keyInput : m.el.querySelector('[data-testid="setup-step-title"]'))?.focus());
    }
  }

  // What PO Boost is, for who is not set up yet.
  const top = () => (current && !current.demo ? null : h('div', { class: 'wl-top' }, logo(44),
    h('div', { class: 'grow' }, h('p', { class: 'wl-lead' }, t('setup.lead')), h('p', { class: 'wl-text' }, t(step === 'review' ? 'setup.review.text' : 'setup.text'))),
    first ? h('div', { class: 'seg', role: 'group', 'aria-label': t('st.language') }, langBtn('en', 'English'), langBtn('fr', 'Français')) : null));

  const langBtn = (code, label) => h('button', {
    type: 'button', 'aria-pressed': String(getLanguage() === code), lang: code, 'data-testid': `setup-lang-${code}`,
    onclick: async () => {
      if (code === getLanguage()) return;
      setLanguage(code);
      document.documentElement.lang = code;
      await store.update(store.KEYS.settings, (s) => ({ ...(s || {}), lang: code }), {}).catch(() => {});
      draw();
    },
  }, label);

  // 1 · 2, the current one said so (aria-current).
  function steps() {
    const at = STEPS.indexOf(step);
    return h('ol', { class: 'setup-steps', 'data-testid': 'setup-steps', 'aria-label': t('setup.steps') }, ...STEPS.map((id, i) => {
      const state = i < at ? 'done' : i === at ? 'current' : 'todo';
      return h('li', { class: `setup-step ${state}`, 'data-step': String(i + 1), 'data-state': state, 'aria-current': state === 'current' ? 'step' : null },
        h('span', { class: 'setup-step-n', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : String(i + 1)),
        h('span', { class: 'setup-step-label' }, h('span', { class: 'sr-only' }, `${t('setup.stepN', { n: i + 1, of: STEPS.length })} `), t(`setup.step.${id}`)));
    }));
  }

  const stepTitle = (text, sub) => [h('h3', { class: 'setup-step-title', tabindex: '-1', 'data-testid': 'setup-step-title' }, text), sub ? h('p', { class: 'muted setup-step-sub' }, sub) : null];

  // `list` has a link that gives access no more: who can give another.
  const askNewLink = (list) => (list.some(accessLost) ? contactButton(using, { testId: 'setup-problem-contact', cls: 'btn sm', need: 'link' }) : null);
  const problemsBox = () => (problems.length ? h('div', { class: 'banner bad setup-problems', role: 'alert', 'data-testid': 'setup-problems' }, icon('alert'),
    problems.length === 1 ? h('span', { class: 'grow' }, using ? problemKept(problems[0]) : problemText(problems[0])) : h('ul', { class: 'grow' }, ...problems.map((p) => h('li', null, problemText(p)))),
    askNewLink(problems)) : null);

  const foot = (...buttons) => h('div', { class: 'modal-foot setup-foot' }, ...buttons);
  const backBtn = (to = 'link') => h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-back', disabled: busy, onclick: () => go(to) }, icon('arrowLeft', { size: 16 }), t('setup.back'));
  const nextBtn = (onclick, label = t('setup.next')) => h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-next', disabled: busy, onclick },
    label, busy ? h('span', { class: 'spinner' }) : icon('chevronRight', { size: 16 }));

  // A field with Continue beside it: on its row, or under its help when the window is narrow (styles/app.css).
  const withNext = (input, label, help, onclick) => h('div', { class: 'field setup-field-next' }, h('label', { for: input.id }, label), input, help, nextBtn(onclick));

  // Back to the first step, on one of its views.
  function go(to) {
    problems = [];
    pending = null;
    pendingLayers = null;
    moved = [];
    got = null;
    waiting = null;
    if (restored) restoredNote = 'cfg.restored.back';
    restored = null;
    candidateRecords = null;
    keyInput.value = '';
    step = 'input';
    view = to;
    draw();
    letGo();
  }

  function show(list) {
    problems = list;
    busy = false;
    draw();
    m.el.querySelector('[data-testid="setup-problems"]')?.scrollIntoView?.({ block: 'nearest' });
  }

  // ---- 1 · the configuration link, and the other ways
  function linkPane() {
    const way = (id, iconName, text, control) => h('div', { class: 'setup-way', 'data-testid': `setup-way-${id}` },
      h('span', { class: 'wl-icon' }, icon(iconName, { size: 18 })),
      h('div', { class: 'grow' }, h('b', null, t(`setup.${id}.title`)), h('p', { class: 'help' }, text)), control);
    // The text itself is not shown: what it holds is (settings recognized, or their key asked for).
    const paste = h('textarea', {
      class: 'input setup-paste', id: 'setup-paste-text', rows: 2, spellcheck: 'false', autocomplete: 'off', 'data-testid': 'setup-paste', placeholder: t('cfg.pasteHere'), 'aria-label': t('setup.paste.title'), disabled: busy,
      onpaste: (e) => {
        const text = e.clipboardData?.getData('text/plain') || '';
        e.preventDefault();
        paste.value = '';
        loadText(text);
      },
    });
    let timer = null;
    paste.addEventListener('input', () => {
      clearTimeout(timer);
      if (paste.value.trim().length < PASTE_MIN) return;
      timer = setTimeout(() => {
        const text = paste.value;
        paste.value = '';
        if (paste.isConnected) loadText(text);
      }, PASTE_WAIT_MS);
    });
    const known = got?.source.kind === 'paste' ? got.read : null;
    const file = way('file', 'file', t('setup.file.text'), h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-file-btn', disabled: busy, onclick: () => fileInput.click() }, icon('upload', { size: 16 }), t('setup.file.btn')));
    file.classList.add('setup-drop');
    file.dataset.testid = 'setup-drop';
    file.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    file.addEventListener('drop', onDrop);
    const pasteWay = way('paste', 'clipboard', t('setup.paste.text'), null);
    pasteWay.querySelector('.grow').append(paste, ...(known ? [h('div', { class: 'banner ok setup-recognised', role: 'status', 'data-testid': 'setup-recognised' }, icon('checkCircle'),
      h('span', { class: 'grow' }, t('cfg.recognised'), ' ', h('b', null, nameOf(known.raw))),
      h('button', { type: 'button', class: 'btn primary sm', 'data-testid': 'setup-paste-next', onclick: () => toReview() }, t('setup.next'), icon('chevronRight', { size: 16 })))] : []));
    // In sight at first start (1.96): who has no organization settings, as the Store's testers, tries PO Boost with it.
    const back = !beforeDemo ? null : way('return', 'building', t('setup.return.text'), h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-return', disabled: busy, onclick: leaveDemo }, icon('arrowLeft', { size: 16 }), t('setup.return.btn')));
    const demo = current?.demo ? back : way('demo', 'sparkles', t('setup.demo.text'), h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-choice-demo', disabled: busy, onclick: startDemo }, t('setup.demo.btn')));
    demo?.classList.add('setup-demo');
    return h('div', { class: 'setup-input' },
      ...stepTitle(t(using ? 'cfg.link.titleChange' : 'cfg.link.title'), t('cfg.link.text')),
      restoredNote ? h('div', { class: 'banner ok', role: 'status', 'data-testid': 'setup-restored' }, icon('checkCircle'), h('span', { class: 'grow' }, t(restoredNote))) : null,
      given() ? h('div', { class: 'banner info', 'data-testid': 'setup-given' }, icon('info'), h('span', { class: 'grow' }, t('cfg.given.filled'))) : null,
      (fillSynced(), syncedSlot),
      withNext(urlInput, t('cfg.link.label'), h('div', { class: 'help', id: 'setup-url-help' }, t('cfg.link.help')), loadUrl),
      demo,
      h('details', { class: 'setup-other', 'data-testid': 'setup-other', open: otherOpen || null, ontoggle: (e) => { otherOpen = e.target.open; } },
        h('summary', { 'data-testid': 'setup-other-toggle' }, icon('chevronRight', { size: 16 }), h('span', null, h('b', null, t('cfg.other')), ' ', h('span', { class: 'muted' }, t(using ? 'cfg.other.text' : 'cfg.other.textFirst')))),
        file, pasteWay,
        way('manual', 'edit', t('setup.manual.text'), h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-choice-myself', disabled: busy, onclick: () => go('manual') }, t('setup.manual.btn'))),
        // Only while PO Boost has no organization's settings: afterward, Settings & help imports it.
        using || beforeDemo ? null : way('restore', 'save', t(current?.demo ? 'setup.restore.textDemo' : 'setup.restore.text'),
          h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-restore-btn', disabled: busy, onclick: current?.demo ? leaveDemo : backup.open }, icon('upload', { size: 16 }), t('setup.restore.btn')))),
      h('p', { class: 'wl-foot', 'data-testid': 'setup-foot' }, icon('info', { size: 14 }), h('span', null, t('setup.foot')), askNewLink(problems) ? null : contactButton(using, { testId: 'setup-contact', cls: 'link-btn', need: withoutLink(using) ? 'first' : 'other' })));
  }

  // "ACME, revision 4" for settings read.
  const nameOf = (raw) => [raw.name || t('cfg.noName'), raw.revision != null ? t('cfg.revision', { n: raw.revision }) : null].filter(Boolean).join(', ');

  // The demo's settings come from its copy of Talentia, read from the package (lib/demo/engine.js). Used at once, unless an
  // organization's are in use, here or saved by another tab meanwhile: reviewed first then.
  async function startDemo() {
    if (busy) return;
    busy = true;
    let replaces = !!using;
    try {
      const stored = storedOrgSettings((await globalThis.chrome.storage.local.get(ORG_KEY))[ORG_KEY], { insecure: INSECURE });
      replaces ||= !!stored && !stored.demo;
      pending = demoOrgSettings(await (await import('../lib/demo/engine.js')).demoOrganization());
    } catch {
      pending = null;
    }
    busy = false;
    if (!pending) return show([{ key: 'org.err.read' }]);
    pendingLayers = null;
    got = null;
    moved = [];
    problems = [];
    if (!replaces) return use();
    step = 'review';
    return draw();
  }

  // ---- a backup, on a computer not set up yet
  // What it holds is imported here (each part ticked, ui/transfer.js); the organization's settings in it are then reviewed
  // and used like any others, or asked for.
  async function restore(file) {
    if (busy) return;
    const settings = await store.get(store.KEYS.settings, {}).catch(() => ({}));
    const showLanguage = (lang) => { setLanguage(lang); document.documentElement.lang = lang; };
    const done = await importFromFile({ settings: settings || {}, showLanguage }, file, { fresh: true });
    if (!done || !m.open) return;
    problems = [];
    got = null;
    otherOpen = false;
    restoredNote = done.found === 'policy' ? 'cfg.restored.policy' : 'cfg.restored.link';
    if (done.access) {
      restored = done.access;
      candidateRecords = restored.records;
      [pending, pendingLayers] = pend(restored.settings, restored.layers);
      step = 'review';
    }
    draw();
  }

  // The organization's settings of before the demo are put back as they were (1.98). None: a backup is restored without the
  // demo, on the first screen.
  async function leaveDemo() {
    if (busy) return;
    busy = true;
    const area = globalThis.chrome.storage.local;
    try {
      if (!beforeDemo) sessionStorage.setItem(RESTORE_KEY, '1');
    } catch { /* the other ways stay folded */ }
    savedHere();
    try {
      await orgRefresh().inTurn(async () => {
        // Left already in another tab: nothing to put back.
        if (!storedOrgSettings((await area.get(ORG_KEY))[ORG_KEY] ?? null, { insecure: INSECURE })?.demo) return;
        if (beforeDemo) await area.set(beforeDemo);
        await area.remove(beforeDemo ? BEFORE_DEMO_KEY : ORG_KEY);
      });
    } catch {
      notSavedHere();
      return void show([{ key: 'org.err.save' }]);
    }
    location.reload();
  }

  function onDrop(e) {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) loadFile(f);
  }

  async function loadFile(file) {
    if (busy) return;
    if (file.size > MAX_SEALED_BYTES) return show([{ key: 'org.err.tooLarge' }]);
    let content;
    try {
      content = await file.text();
    } catch {
      return show([{ key: 'org.err.read' }]);
    }
    await take(content, newSource('file', { label: file.name }));
  }

  // Settings pasted (1.74): as large as a file may be. Recognized first (their name), then reviewed.
  async function loadText(value) {
    if (busy) return;
    otherOpen = true;
    got = null;
    if (!value.trim()) return show([{ key: 'org.err.pasteEmpty' }]);
    if (new TextEncoder().encode(value).length > MAX_SEALED_BYTES) return show([{ key: 'org.err.tooLarge' }]);
    await take(value, newSource('paste'), { wait: true });
  }

  async function loadUrl() {
    if (busy) return;
    // No await before: the browser asks for the site as the click allows (ui/org-links.js).
    const reading = readSettingsLink(urlInput.value.trim());
    busy = true;
    problems = [];
    got = null;
    draw();
    await linkRead(await reading);
  }

  async function linkRead(read) {
    busy = false;
    if (!m.open) return;
    const source = read.url ? newSource('link', { label: new URL(read.url).host, url: read.url }) : null;
    if (read.need === 'key') return askKey(source, read);
    if (read.problems) return show(read.problems);
    got = { source, read };
    await toReview();
  }

  // ---- the link and key the user's other computer synced (1.99): shown, and read only at a click, from an approved account
  let synced = null;
  // The link used from them: sync goes on here once saved.
  let fromSync = '';
  const syncedSlot = h('div');
  const fillSynced = () => {
    const url = synced && settingsLinkOf(synced.url, { insecure: INSECURE }).url;
    syncedSlot.replaceChildren(...(url ? [h('div', { class: 'banner info setup-synced', 'data-testid': 'setup-synced' }, icon('cloud'),
      h('div', { class: 'grow' }, h('b', null, t('psync.new.title')),
        h('div', { class: 'help' }, t('psync.new.from', { name: synced.name || t('cfg.noName'), from: synced.from || t('psync.new.other'), day: dayOf(synced.at) })),
        h('div', { class: 'help', 'data-testid': 'setup-synced-site' }, t('psync.new.site', { host: url.host })),
        h('div', { class: 'help', 'data-testid': 'setup-synced-talentia' }, t('psync.new.talentia', { url: synced.talentia })),
        h('div', { class: 'help' }, t('psync.new.text'))),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-synced-use', disabled: busy, onclick: useSynced }, t('psync.new.btn')))] : []));
  };
  const onSynced = (value) => {
    const item = linkItem(value);
    synced = item?.url ? item : null;
    fillSynced();
  };
  const watchSynced = (changes, area) => { if (area === 'sync' && changes[LINK_KEY]) onSynced(changes[LINK_KEY].newValue); };
  if (!using) {
    Promise.resolve(globalThis.chrome?.storage?.sync?.get(LINK_KEY)).then((v) => onSynced(v?.[LINK_KEY]), () => {});
    globalThis.chrome?.storage?.onChanged?.addListener(watchSynced);
  }

  async function useSynced() {
    if (busy || !synced) return;
    const item = synced;
    const url = settingsLinkOf(item.url, { insecure: INSECURE }).url;
    // The site and the account asked at once: the browser allows it in the click's own task only.
    const asked = askForAccount(url.protocol === 'https:' ? [patternOf(url.origin)] : []);
    busy = true;
    problems = [];
    got = null;
    draw();
    const refuse = (key) => {
      busy = false;
      if (m.open) show([{ key }]);
    };
    if (!(await asked)) return refuse('psync.refused');
    const { state } = await createAccountCheck()(item.tenants);
    if (state !== 'approved') return refuse(`psync.why.${state}`);
    const read = await readSettingsLink(item.url, { keys: item.keys, asked: Promise.resolve(true) });
    // As on the other computer: a link that served signed files gives nothing else here.
    if (item.signed && read.raw && !read.signed) {
      letGoUnused();
      return refuse('org.err.unsigned');
    }
    fromSync = item.url;
    await linkRead(read);
  }

  // Settings read (a file's or pasted text): their key asked for, else reviewed.
  async function take(content, source, { wait = false } = {}) {
    const read = await readContent(content, { keys: [linkPolicy().key].filter(Boolean), role: 'any', insecure: INSECURE });
    if (!m.open) return undefined;
    if (read.need === 'key') return askKey(source, read);
    if (read.problems) return show(read.problems);
    got = { source, read };
    problems = [];
    return wait ? draw() : toReview();
  }

  // ---- 1b · the key of encrypted settings
  function askKey(source, { text }) {
    waiting = { source, text };
    problems = [];
    keyInput.value = '';
    view = 'key';
    draw();
  }

  function keyPane() {
    const { source } = waiting;
    const from = t(`cfg.key.from.${source.kind}`, { name: source.label || '' });
    return h('div', { class: 'setup-input', 'data-testid': 'setup-key-pane' },
      ...stepTitle(t('cfg.key.title'), t('cfg.key.text', { from })),
      withNext(keyInput, t('cfg.key.label'), h('div', { class: 'help', id: 'setup-key-help' }, t('cfg.key.help')), openWithKey),
      h('p', { class: 'wl-foot' }, icon('lock', { size: 14 }), h('span', null, t(source.kind === 'link' ? 'cfg.key.kept' : 'cfg.key.once'))),
      foot(backBtn()));
  }

  async function openWithKey() {
    if (busy) return;
    const typed = await readUserKey(keyInput.value);
    if (typed.problem) return show([typed.problem]);
    const { source, text } = waiting;
    const read = await readContent(text, { keys: [typed.key.text], role: 'any', insecure: INSECURE });
    if (read.problems) return show(read.problems);
    got = { source, read };
    keyInput.value = '';
    await toReview();
  }

  // The place among the settings in use of a link to the file just read, renewed or the same: 0 for the main ones, -1 for none.
  const placeOfFile = () => (got?.source.kind === 'link' ? currentLayers.findIndex((l) => l.source.kind === 'link' && sameFile(l.source.url, got.source.url)) : -1);

  // Settings read, to review as `action` uses them: alone, or with those in use; those of a link in use, where they were.
  async function toReview() {
    await layersRead;
    const onTop = currentLayers.length > 1;
    action = got.read.role === 'added' || (placeOfFile() > 0 && got.read.addition) ? 'add' : using && onTop ? 'base' : 'replace';
    const list = compose();
    if (list) return show(list);
    problems = [];
    step = 'review';
    return draw();
  }

  // The settings to review; the problems when they cannot be made.
  function compose() {
    const { source, read } = got;
    let result;
    if (action === 'add') {
      if (!using) return [{ key: 'org.err.partialBase' }];
      result = addLayer(currentLayers, { source: { ...source, role: 'added' }, raw: read.role === 'added' ? read.raw : read.addition }, { insecure: INSECURE });
    } else {
      const base = { source: { ...source, role: 'base', id: 'base' }, raw: read.raw };
      // The same file is not read twice: the main settings replace those it gave on top.
      const kept = action === 'base' ? currentLayers.slice(1).filter((l) => !(l.source.kind === 'link' && sameFile(l.source.url, source.url))) : [];
      const layers = [base, ...kept];
      result = composeOrg(layers, { insecure: INSECURE });
      if (result.settings) result.layers = layers;
    }
    if (result.problems) return result.problems;
    [pending, pendingLayers] = pend(result.settings, result.layers);
    return null;
  }

  // ---- typed in
  function manualForm() {
    manual ||= { name: '', talentiaUrl: '', signInName: '', vdoc: Object.fromEntries(VDOC_FIELDS.map((f) => [f, ''])), vdocOpen: false };
    const field = (id, label, value, set, { hint = '', type = 'text', placeholder = '' } = {}) => h('div', { class: 'field' },
      h('label', { for: `setup-f-${id}` }, label),
      h('input', {
        type, class: 'input', id: `setup-f-${id}`, value, placeholder, spellcheck: 'false', autocomplete: 'off', 'data-testid': `setup-f-${id}`,
        oninput: (e) => set(e.target.value),
      }),
      hint ? h('div', { class: 'help' }, hint) : null);
    const vdocBox = h('details', { class: 'setup-vdoc', open: manual.vdocOpen || null, ontoggle: (e) => { manual.vdocOpen = e.target.open; } },
      h('summary', { 'data-testid': 'setup-vdoc-toggle' }, t('org.f.vdoc')),
      h('p', { class: 'help' }, t('org.f.vdocHelp')),
      h('div', { class: 'setup-grid' }, ...VDOC_FIELDS.map((f) => field(`vdoc-${f}`, t(`org.f.vdoc.${f}`), manual.vdoc[f], (v) => { manual.vdoc[f] = v; },
        f === 'url' ? { type: 'url', placeholder: 'https://vdoc-yourcompany.fr.saas-talentia.eu' } : {}))));
    return h('form', {
      class: 'setup-form', 'data-testid': 'setup-form', novalidate: true,
      onsubmit: (e) => { e.preventDefault(); checkManual(); },
    },
    ...stepTitle(t('setup.manual.title'), t('setup.manual.text')),
    field('name', t('org.f.name'), manual.name, (v) => { manual.name = v; }),
    field('talentia', t('org.f.talentiaUrl'), manual.talentiaUrl, (v) => {
      manual.talentiaUrl = v;
      // A sign-in link pasted here gives the sign-in name too.
      const found = addressOf(v, { insecure: INSECURE })?.signInName;
      const nameInput = m.el.querySelector('[data-testid="setup-f-signin"]');
      if (found && nameInput && !nameInput.value) { manual.signInName = found; nameInput.value = found; }
    }, { type: 'url', placeholder: 'https://yourcompany.finance.talentiacloud.com', hint: t('org.f.talentiaHelp') }),
    field('signin', t('org.f.signInName'), manual.signInName, (v) => { manual.signInName = v; }, { hint: t('org.f.signInHelp') }),
    vdocBox,
    foot(backBtn(), h('button', { type: 'submit', class: 'btn primary', 'data-testid': 'setup-next' }, t('setup.next'), icon('chevronRight', { size: 16 }))));
  }

  function checkManual() {
    const vdocGiven = Object.values(manual.vdoc).some((v) => String(v).trim());
    const read = parseOrgSettings({
      name: manual.name, talentia: { url: manual.talentiaUrl, signInName: manual.signInName }, vdoc: vdocGiven ? manual.vdoc : null,
    }, { source: { kind: 'manual' }, insecure: INSECURE });
    if (read.problems) return void show(read.problems);
    const raw = exportOrgSettings(read.settings);
    got = { source: newSource('manual'), read: { raw, addition: raw, role: 'base', signed: false } };
    toReview();
  }

  // ---- 2 · the demo instead of an organization's settings: what it costs, then a choice
  function demoReview() {
    return h('div', { class: 'setup-review', 'data-testid': 'setup-review' },
      ...stepTitle(t('setup.demo.ask')),
      h('div', { class: 'banner info', role: 'status', 'data-testid': 'setup-demo-replaces' }, icon('info'), h('span', { class: 'grow' }, t('setup.demo.replaces'))),
      h('p', { class: 'wl-foot' }, icon('info', { size: 14 }), h('span', null, t('setup.demo.note'))),
      reviewFoot(t('setup.demo.btn')));
  }

  const reviewFoot = (primary) => foot(
    candidate && !first ? null : backBtn(got?.source.kind === 'manual' ? 'manual' : 'link'),
    // Settings in use (1.74): kept as they are, nothing changed.
    current && !first ? h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-keep', disabled: busy, onclick: () => m.close() }, t('setup.keep')) : null,
    h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-use', disabled: busy, onclick: use }, icon('check', { size: 16 }), primary));

  // ---- 2 · shown before used
  function review() {
    const s = pending;
    if (s.demo) return demoReview();
    const before = using;
    // Every value, those that would change the settings in use marked (1.64.4); the sensitive ones in red (1.74).
    const rows = orgRows(s, { ids: 'setup-r-', before });
    const warnings = [
      !isTalentiaCloud(s.talentia.url) ? t('org.warn.talentia', { host: new URL(s.talentia.url).host }) : null,
      s.vdoc && !isVdocCloud(s.vdoc.url) ? t('org.warn.vdoc', { host: new URL(s.vdoc.url).host }) : null,
      got?.read.wasSigned ? t('cfg.wasSigned') : got?.read.keyUnused ? t('cfg.given.unsigned') : null,
      before?.revision != null && s.revision != null && s.revision < before.revision ? t('cfg.older', { current: before.revision, revision: s.revision }) : null,
    ].filter(Boolean);
    const sensitive = before ? sensitiveList(before, s) : [];
    const changing = !!before && !sameSettings(before, s);
    const renewed = currentLayers[placeOfFile()] && currentLayers[placeOfFile()].source.url !== got.source.url;
    return h('div', { class: 'setup-review', 'data-testid': 'setup-review' },
      ...stepTitle(t('setup.q.review')),
      identity(s, before),
      howUsed(),
      failures.length ? h('div', { class: 'banner warn', role: 'status', 'data-testid': 'setup-failures' }, icon('alert'),
        h('ul', { class: 'grow' }, ...failures.map((f) => h('li', null, sourceFailed(f.source), ' ', f.problems.map(problemText).join(' ')))),
        askNewLink(failures.flatMap((f) => f.problems))) : null,
      before && !changing ? h('div', { class: 'banner info', 'data-testid': 'setup-same' }, icon('info'), h('span', { class: 'grow' }, t(renewed ? 'cfg.sameNewLink' : 'setup.same'))) : null,
      sensitive.length ? h('div', { class: 'banner bad setup-sensitive', role: 'alert', 'data-testid': 'setup-sensitive' }, icon('alert'),
        h('div', { class: 'grow' }, h('b', null, tn('setup.sensitive', sensitive.length)), h('ul', null, ...sensitive.map((x) => h('li', { 'data-field': x.field }, h('b', null, x.label), x.value ? [getLanguage() === 'fr' ? '\u00a0: ' : ': ', x.value] : null))))) : null,
      ...warnings.map((w) => h('div', { class: 'banner warn', 'data-testid': 'setup-warning' }, icon('alert'), h('div', { class: 'grow' }, w))),
      moved.length ? h('div', { class: 'banner info', role: 'status', 'data-testid': 'setup-moved' }, icon('info'),
        h('ul', { class: 'grow' }, ...moved.map((x) => h('li', { 'data-testid': 'setup-moved-link' },
          t('setup.movedLink', { service: movedName(s, x.service), from: shownLink(x.from), to: shownLink(x.to) }))))) : null,
      changing ? changesBox(before, s) : null,
      summary(s),
      before ? null : turnsOn(s),
      h('details', { class: 'setup-details', 'data-testid': 'setup-details' },
        h('summary', null, t(changing ? 'setup.details.changes' : 'setup.details')), h('div', { class: 'kv' }, ...rows,
          h('div', { class: 'k' }, t('setup.s.sources')), h('div', { class: 'v' }, sourcesBox(s, { ids: 'setup-r-' })))),
      h('p', { class: 'wl-foot' }, icon('shield', { size: 14 }), h('span', null, t('setup.permission', { hosts: [...new Set([...orgOrigins(s), ...linkOrigins(s)])].map((o) => new URL(o).host).join(', ') }))),
      reviewFoot(t(current ? 'setup.apply' : 'setup.start')));
  }

  // Whose settings, which revision, from where, whether they are protected and keep themselves up to date.
  function identity(s, before) {
    const was = before?.revision;
    const revision = s.revision == null ? null : was != null && was !== s.revision ? t('cfg.revisionFrom', { from: was, n: s.revision }) : t('cfg.revision', { n: s.revision });
    const from = got ? t(`cfg.from.${got.source.kind}`, { name: got.source.label || '' }) : restored ? t('cfg.from.backup') : null;
    // Settings read from a link keep themselves up to date; others do not.
    const link = got ? got.source.kind === 'link' : !!pendingLayers?.some((l) => l.source.kind === 'link' && l.source.url);
    return h('div', { class: 'setup-identity', 'data-testid': 'setup-identity' },
      h('span', { class: 'wl-icon' }, icon('building', { size: 20 })),
      h('div', { class: 'grow' },
        h('div', { class: 'setup-identity-name' }, h('b', { 'data-testid': 'setup-s-name' }, s.name || t('cfg.noName')),
          got && got.source.kind !== 'manual' ? h('span', { class: `chip${got.read.signed ? ' ok' : ''}`, 'data-testid': 'setup-protected' }, icon(got.read.signed ? 'lock' : 'eye', { size: 12 }), t(got.read.signed ? 'cfg.sealed' : 'cfg.clear')) : null),
        h('div', { class: 'muted', 'data-testid': 'setup-s-from' }, [revision, from].filter(Boolean).join(' · ')),
        link || got ? h('div', { class: 'help', 'data-testid': 'setup-s-updates' }, t(link ? 'cfg.updates.auto' : 'cfg.updates.none')) : null));
  }

  // Whole settings read while others are in use: what becomes of those.
  function howUsed() {
    if (!using || !got || got.read.role !== 'base') return null;
    // The main settings' own file is not added on top of itself.
    const ids = [currentLayers.length > 1 ? 'base' : null, 'replace', got.read.addition && placeOfFile() !== 0 ? 'add' : null].filter(Boolean);
    if (ids.length < 2) return null;
    return h('div', { class: 'setup-actions', role: 'radiogroup', 'aria-labelledby': 'setup-action-label' },
      h('div', { class: 'k', id: 'setup-action-label' }, t('cfg.how')),
      ...ids.map((id) => h('label', { class: `setup-action${action === id ? ' selected' : ''}`, 'data-testid': `setup-action-${id}` },
        h('input', { type: 'radio', name: 'setup-action', value: id, checked: action === id || null, onchange: () => choose(id) }),
        h('span', null, h('b', null, t(`cfg.how.${id}`)), h('span', { class: 'muted' }, t(`cfg.how.${id}.text`))))));
  }
  function choose(id) {
    const last = action;
    action = id;
    problems = compose() || [];
    if (problems.length) action = last;
    draw();
    m.el.querySelector(`input[name="setup-action"][value="${action}"]`)?.focus();
  }

  // The sites PO Boost connects to and what it shares with them, before and after.
  function sensitiveList(before, s) {
    const lang = getLanguage();
    const change = (a, b) => `${a || '—'} → ${b || '—'}`;
    const values = {
      'talentia.url': () => change(before.talentia?.url, s.talentia?.url),
      'vdoc.url': () => change(before.vdoc?.url, s.vdoc?.url),
      'companion.url': () => change(before.companion?.url, s.companion?.url),
      'companion.features': () => Object.entries(s.companion?.features || {}).filter(([f, on]) => on === true && before.companion?.features?.[f] !== true).map(([f]) => t(`org.feature.${f}`)).join(', '),
      invoiceLinks: () => change(...[before, s].map((x) => (x.invoiceLinks || []).flatMap((l) => l.hosts).join(', '))),
      'vdoc.mail': () => change(mailSettingsText(before.vdoc), mailSettingsText(s.vdoc)),
    };
    const labels = { 'talentia.url': 'org.k.talentia', 'vdoc.url': 'org.k.vdoc', 'companion.url': 'org.k.companion', 'companion.scope': 'org.f.companion.scope', 'companion.features': 'org.k.companion', 'vdoc.invoices': 'org.k.vdocInvoices', 'vdoc.mail': 'org.k.vdocMail', invoiceLinks: 'org.k.invoiceLinks' };
    return [
      ...sensitiveOrgChanges(before, s).map((field) => ({ field, label: t(labels[field]), value: values[field]?.() || '' })),
      ...serviceChanges(before, s).filter((c) => c.sensitive).map((c) => {
        const shared = c.changes.filter((x) => x.sensitive).map((x) => (x.field === 'origin' ? change(x.before, x.after) : t(`svc.f.${x.field}`)));
        const sv = servicesOf(s).find((x) => x.id === c.id);
        return {
          field: `services.${c.id}`, label: c.name?.[lang] || c.name?.en || c.id,
          value: c.kind === 'added' ? t('cfg.newService', { host: sv ? serviceHost(sv) : '' }) : shared.join(', '),
        };
      }),
    ];
  }

  // What these settings add, change or take out, a line for each part.
  function changesBox(before, s) {
    const lang = getLanguage();
    const parts = sectionChanges(before, s).filter((x) => x.section !== 'services' && !(x.section === 'companion' && companionAlias(s)))
      .map((x) => ({ id: x.section, state: x.state, label: t(`cfg.part.${x.section}`) }));
    const services = serviceChanges(before, s).map((c) => ({ id: `services.${c.id}`, state: { added: 'new', removed: 'removed', changed: 'changed' }[c.kind], label: c.name?.[lang] || c.name?.en || c.id }));
    const list = [...parts, ...services];
    return h('div', { class: 'setup-changes', 'data-testid': 'setup-changes' }, h('h4', null, t('cfg.changes')),
      list.length ? h('ul', null, ...list.map((x) => h('li', { 'data-part': x.id, 'data-state': x.state },
        h('span', { class: `chip${{ new: ' ok', removed: ' bad' }[x.state] || ' warn'}` }, t(`cfg.state.${x.state}`)), x.label))) : h('p', { class: 'muted' }, t('cfg.changes.other')));
  }

  // At first start: what these settings turn on, and what stays off.
  function turnsOn(s) {
    const items = orgStatus(s);
    const names = (list) => list.map((x) => t(`orgst.${x.id}.name`));
    const on = [...names(items.filter((x) => x.status === 'on')), ...servicesOf(s).map((x) => serviceName(x, getLanguage()))];
    const off = names(items.filter((x) => x.status === 'off' || x.status === 'limited'));
    return h('div', { class: 'setup-changes', 'data-testid': 'setup-on' }, h('h4', null, t('cfg.turnsOn')),
      h('ul', null, ...[t('cfg.turnsOn.orders'), ...on].map((x) => h('li', null, icon('check', { size: 14 }), x))),
      off.length ? h('p', { class: 'help', 'data-testid': 'setup-off' }, t('cfg.staysOff', { list: off.join(', ') })) : null);
  }

  const movedName = (s, id) => { const x = servicesOf(s).find((y) => y.id === id); return x ? serviceName(x, getLanguage()) : id; };

  // The sites PO Boost will work with.
  function summary(s) {
    const lang = getLanguage();
    const item = (id, k, v) => [h('div', { class: 'k' }, k), h('div', { class: 'v', 'data-testid': `setup-s-${id}` }, v)];
    const list = servicesOf(s);
    return h('div', { class: 'kv setup-summary', 'data-testid': 'setup-summary' },
      ...item('talentia', t('org.k.talentia'), `${s.talentia.url} · ${s.talentia.signInName}`),
      ...item('vdoc', t('org.k.vdoc'), s.vdoc ? s.vdoc.url : t('org.vdocNone')),
      ...item('services', t('setup.s.services'), list.length ? list.map((x) => `${serviceName(x, lang)} (${serviceHost(x)})`).join(', ') : t('setup.s.none')));
  }

  // Saved once the browser lets PO Boost reach the addresses, and the links to read them again from (asked as the click
  // allows); the page then starts with them. The dialog stays open meanwhile (closing it lets go of the sites being asked for).
  async function use() {
    if (busy || !pending) return;
    const s = pending;
    busy = true;
    m.setDismissible(false);
    const origins = s.demo ? [] : [...new Set([...orgOrigins(s), ...linkOrigins(s)])];
    const secure = origins.filter((o) => o.startsWith('https:'));
    let granted = true;
    if (secure.length) {
      try {
        granted = await permissions().request({ origins: secure.map(patternOf) });
      } catch {
        granted = false;
      }
    }
    const fail = (key) => { m.setDismissible(!first); return show([{ key }]); };
    if (!granted) return fail('org.err.permission');
    const area = globalThis.chrome.storage.local;
    let before = null;
    let kept = null;
    savedHere();
    try {
      // One at a time with a refresh from the links (lib/org-refresh.js), which would put its own settings back.
      await orgRefresh().inTurn(async () => {
        const stored = await area.get([ORG_KEY, LAYERS_KEY, LINKS_KEY, DATA_ORIGIN_KEY, PROMPTS_KEY]);
        before = storedOrgSettings(stored[ORG_KEY], { insecure: INSECURE });
        kept = stored[DATA_ORIGIN_KEY] || null;
        // The settings, and the layers they are made of (1.74: to add on top of, and read again from their links).
        if (s.demo || !pendingLayers) {
          // The demo takes the place of the organization's, kept aside until it is left (1.98).
          const aside = Object.fromEntries([ORG_KEY, LAYERS_KEY, LINKS_KEY].filter((k) => stored[k] != null).map((k) => [k, stored[k]]));
          await area.set({ [ORG_KEY]: s, ...(before && !before.demo ? { [BEFORE_DEMO_KEY]: aside } : {}) });
          await area.remove([LAYERS_KEY, LINKS_KEY]);
          return;
        }
        const chosen = !!got && action !== 'add';
        const given = linkPolicy();
        const links = linksAfter(stored[LINKS_KEY], s, {
          added: recordsRead(linksOf(stored[LINKS_KEY]).links), renamed: moved, version: appVersion(),
          // Other main settings: from the link IT gave, or not.
          policy: chosen ? (sameFile(got.source.url, given.link) && given.link) || '' : null,
        });
        // Settings another tab saved meanwhile, a new link given by these, or a backup's: the links are read again right away.
        if (restored || got?.read.updates?.link || (before && using && !sameSettings(before, using))) links.nextAt = 0;
        const notes = [withoutLink(s) ? 'none' : '', chosen && given.link && links.policy !== given.link ? givenId(given.link) : ''].filter(Boolean);
        await area.set({
          [ORG_KEY]: s, [LAYERS_KEY]: pendingLayers, [LINKS_KEY]: links,
          // Set up without a link, or not with the one IT gave: the advice about it waits (lib/org-prompts.js).
          ...(notes.length ? { [PROMPTS_KEY]: promptNoted(stored[PROMPTS_KEY], notes) } : {}),
          // From the demo, or from nothing: what was added before was not deleted by the user (lib/profile-sync-data.js).
          ...(!before || before.demo ? { [ORG_ANEW_KEY]: true } : {}),
        });
        await area.remove(BEFORE_DEMO_KEY);
      });
    } catch {
      notSavedHere();
      return fail('org.err.save');
    }
    // Another Talentia (1.66): the POs PO Boost kept of the one before are not its (the ledger, in all its keys), nor its
    // people's names (lib/people.js), nor the owners its texts gave (KEYS.ownerCache; those kept in this browser only,
    // the user's own, stay), nor the links and attributes read or waiting to be written (1.98), nor VDoc's approvals kept,
    // the POs locked for a receipt and their lines' units. The Talentia those were kept
    // for is remembered (DATA_ORIGIN_KEY), the demo in between or not: organization A, the demo, then organization B clears
    // A's too. What could not be cleared stays said to be A's: cleared at the next save, never taken for B's (lib/waiting.js).
    const keptFor = kept || (before && !before.demo ? before.talentia.url : null);
    if (!s.demo) {
      const { people, peopleRead, ownerCache, exportCache, linkCache, linkPending, attributeCache, attributeWaiting, vdocDocs, receiptLocks, poUnits } = store.KEYS;
      const others = keptFor && keptFor !== s.talentia.url ? [...store.LEDGER_STORAGE_KEYS, people, peopleRead, ownerCache, exportCache, linkCache, linkPending, attributeCache, attributeWaiting, vdocDocs, receiptLocks, poUnits] : [];
      const cleared = await area.remove(others).then(() => true, () => false);
      await area.set({ [DATA_ORIGIN_KEY]: cleared ? s.talentia.url : keptFor }).catch(() => {});
    } else if (!kept && keptFor) {
      await area.set({ [DATA_ORIGIN_KEY]: keptFor }).catch(() => {});
    }
    // Every other site is let go: those of the settings no longer used, and any a settings link left (1.64.1).
    await letGoUnused(s, origins);
    saved = true;
    await Promise.resolve(onSaved?.()).catch(() => {});
    if (!first) toast(t('setup.saved'), 'ok', 4000);
    // Set up from what the user's other computer synced: synced here too.
    if (!s.demo && fromSync && got?.source.kind === 'link' && sameFile(got.source.url, fromSync)) {
      await syncAsk('on');
      await syncAsk('link-on');
    }
    // A service added that works through its site (1.75): PO Boost asked there now, as a click of its own allows (it can
    // be declined, and asked later from Settings & help → Services).
    const added = connectedServices(s).filter((x) => wantsPage(x) && !connectedServices(before).some((y) => y.origin === x.origin));
    const missing = [];
    for (const x of added) if (!(await permissions()?.contains({ origins: [patternOf(x.origin)] }).catch(() => false))) missing.push(x);
    const next = () => (missing.length ? connectStep(missing) : location.reload());
    // Sync may need one click (1.99), asked while the user is here.
    if (!s.demo && await stepNeeded()) return syncStep(next);
    return next();
  }

  function syncStep(next) {
    busy = false;
    m.setDismissible(false);
    m.setTitle(t('setup.title'));
    m.setContent(h('div', { class: 'setup-connect', 'data-testid': 'setup-sync' },
      h('div', { class: 'banner ok' }, icon('checkCircle'), h('span', { class: 'grow' }, t('setup.saved'))),
      h('h3', null, t('psync.title')),
      h('p', null, t('psync.allowText'))));
    m.setFooter(stepButtons(next));
  }

  // What is known of the links just read, by address, the ones that followed a service to its new site included. `links`: the
  // records so far, whose keys a renewed link keeps.
  function recordsRead(links) {
    const records = { ...(candidateRecords || {}) };
    if (got?.source.kind === 'link') records[got.source.url] = loadedRecord(got.read, { known: recordFor(links, got.source.url) });
    for (const { from, to } of moved) if (records[from]) records[to] = records[from];
    return records;
  }

  // "Allow PO Boost on {host}?" for the services just added: Allow (the browser asks), or Later. Then PO Boost starts again.
  function connectStep(list) {
    busy = false;
    m.setDismissible(false);
    const names = list.map((x) => serviceName(x, getLanguage())).join(', ');
    const hosts = list.map((x) => serviceHost(x)).join(', ');
    m.setTitle(t('setup.title'));
    m.setContent(h('div', { class: 'setup-connect', 'data-testid': 'setup-connect' },
      h('div', { class: 'banner ok' }, icon('checkCircle'), h('span', { class: 'grow' }, t('setup.saved'))),
      h('h3', null, t('svc.c.title', { service: names })),
      h('p', null, t('svc.c.text', { service: names, host: hosts })),
      h('p', { class: 'help' }, t('svc.c.later'))));
    m.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-connect-later', onclick: () => location.reload() }, t('svc.c.laterBtn')),
      h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'setup-connect-allow',
        onclick: () => {
          // Asked at once, in the click's own task.
          let asked;
          try { asked = Promise.resolve(permissions().request({ origins: list.map((x) => patternOf(x.origin)) })); } catch { asked = Promise.resolve(false); }
          asked.catch(() => false).then(() => globalThis.chrome.runtime.sendMessage({ kind: 'svc-follow' }).catch(() => {})).finally(() => location.reload());
        },
      }, icon('check', { size: 16 }), tnHost(list)),
    ]);
  }
  const tnHost = (list) => (list.length === 1 ? t('svc.allowOn', { host: serviceHost(list[0]) }) : t('svc.allowAll'));

  if (link) {
    urlInput.value = link;
    loadUrl();
  } else draw();
  return m;
}

// Whether the page started again to restore a backup (once).
function restoreAsked() {
  try {
    const asked = sessionStorage.getItem(RESTORE_KEY) === '1';
    sessionStorage.removeItem(RESTORE_KEY);
    return asked;
  } catch {
    return false;
  }
}

// The Talentia address the POs, names and owners kept in this browser were read from (never in backups).
const DATA_ORIGIN_KEY = 'orgDataOrigin';

const listsText = (s) => tn('org.lists', s.lineLists.length, { values: s.lineLists.reduce((n, l) => n + l.items.length, 0) });

// The sources settings are made of (1.74): one line each, its role (the base, or added on top), where it came from and
// when (yyyy-MM-dd), and whether it can be read again.
export function sourcesBox(s, { ids } = {}) {
  const list = s.sources?.length ? s.sources : [{ id: 'base', role: 'base', ...(s.source || {}), kind: s.source?.kind === 'url' ? 'link' : s.source?.kind }];
  // Numbered (1.74.1): "1. Base: file a.json · 2026-12-06", and whether it can be read again.
  const what = (src) => {
    const kind = src.kind === 'url' ? 'link' : src.kind;
    return t(`org.src.what.${['file', 'link', 'paste', 'manual', 'demo', 'build', 'service'].includes(kind) ? kind : 'manual'}`, { name: src.label || '', url: shownLink(src.url) });
  };
  const note = (src) => t(`org.src.note.${src.kind === 'link' || src.kind === 'url' ? 'link' : src.kind === 'service' ? 'service' : src.kind === 'file' ? 'file' : src.kind === 'paste' ? 'paste' : 'other'}`, { name: src.label || '' });
  return h('ol', { class: 'org-sources', 'data-testid': `${ids}sources` }, ...list.map((src, i) => h('li', { 'data-testid': `${ids}source-item`, 'data-id': src.id, 'data-kind': src.kind },
    h('span', { 'data-testid': `${ids}source-line` }, `${i + 1}. `, t(src.role === 'added' ? 'org.src.line.added' : 'org.src.line.base', { what: what(src) }), dayOf(src.at) ? ` · ${dayOf(src.at)}` : ''),
    h('div', { class: 'help', 'data-testid': `${ids}source-note` }, note(src)))));
}

// The sources a section's values came from, shown beside them once settings are made of several (1.74).
function fromChip(s, section) {
  if ((s.sources?.length || 0) < 2) return null;
  const list = sourcesOfSection(s, section);
  if (!list.length) return null;
  return h('span', { class: 'org-from muted', 'data-testid': 'org-from', 'data-section': section }, ` · ${t('org.fromSource', { source: list.map(sourceLabel).join(', ') })}`);
}

const VDOC_NAMES = VDOC_FIELDS.filter((f) => f !== 'url');
const mailSettingsText = (vdoc) => {
  const m = vdoc?.mail;
  if (!m) return '';
  return [m.inVdocOnly ? t('org.vdocMail.inVdocOnly') : null,
    m.translation ? t('org.vdocMail.translation', { name: m.translation.name, url: m.translation.url }) : null,
    m.templates ? t('org.vdocMail.templates', { list: m.templates.map((x) => x.lang).join(', ') }) : null].filter(Boolean).join(' · ');
};
// An article guide in a line (1.88): its title, how many articles, its source, its companies.
const articleGuideText = (g) => [g.title, tn('ag.count', g.articles.length), g.source ? t('ag.source', { source: g.source }) : null,
  g.companies.length ? t('ag.companies', { list: g.companies.join(', ') }) : t('ag.allCompanies')].filter(Boolean).join(' · ');
// The attributes of POs in a line (1.97): how many, and their names.
const attributesText = (a) => `${tn('org.attributes.count', a.list.length)}: ${a.list.map((d) => nameIn(d, getLanguage())).join(', ')}`;
const listsOf = (s) => JSON.stringify(exportOrgSettings(s).lineLists || []);

// The organization settings as the rows of a .kv grid, for their review and Settings & help: every VDoc name and state
// (they tell where its pages are and which POs are approved or sent) and the starter lists' values (1.64.4). `ids`: the
// test ids' prefix. `before`: the settings in use, each value these would change marked.
export function orgRows(s, { ids, before = null } = {}) {
  const rows = [];
  // A sensitive change (1.74: Talentia's or VDoc's address) in red.
  const row = (k, v, id, { sub = false, changed = false, sensitive = false, from = null } = {}) => rows.push(
    h('div', { class: sub ? 'k sub' : 'k' }, k, changed ? [' ', h('span', { class: `org-changed${sensitive ? ' sensitive' : ''}`, 'data-testid': `${ids}changed`, 'data-sensitive': sensitive ? 'true' : null }, t(sensitive ? 'org.changedSensitive' : 'org.changed'))] : null),
    h('div', { class: `v${sub ? ' sub' : ''}${changed ? ' changed' : ''}${changed && sensitive ? ' sensitive' : ''}`, 'data-testid': `${ids}${id}`, 'data-changed': changed ? 'true' : null }, v, from ? fromChip(s, from) : null));
  const differs = (a, b) => !!before && (a || '') !== (b || '');
  if (s.name || before?.name) row(t('org.k.name'), s.name || '—', 'name', { changed: differs(s.name, before?.name), from: 'name' });
  if (s.contact || before?.contact) row(t('cfg.part.contact'), contactShown(s.contact) || '—', 'contact', { changed: differs(s.contact, before?.contact) });
  row(t('org.k.talentia'), s.talentia.url, 'talentia', { changed: differs(s.talentia.url, before?.talentia?.url), sensitive: true, from: 'talentia' });
  row(t('org.k.signIn'), s.talentia.signInName, 'signin', { changed: differs(s.talentia.signInName, before?.talentia?.signInName) });
  row(t('org.k.vdoc'), s.vdoc ? s.vdoc.url : t('org.vdocNone'), 'vdoc', { changed: differs(s.vdoc?.url, before?.vdoc?.url), sensitive: true, from: 'vdoc' });
  if (s.vdoc) {
    for (const f of VDOC_NAMES) row(t(`org.f.vdoc.${f}`), s.vdoc[f] || '—', `vdoc-${f}`, { sub: true, changed: differs(s.vdoc[f], before?.vdoc?.[f]) });
  }
  // The labels VDoc's pages are read by, those the settings name otherwise (1.81): each as "key: label".
  const labelsOf = (v) => Object.entries(v?.labels || {}).map(([k, l]) => `${k}: ${l}`).join(' · ');
  if (s.vdoc?.labels || before?.vdoc?.labels) {
    row(t('org.k.vdocLabels'), labelsOf(s.vdoc) || '—', 'vdoc-labels', { sub: true, changed: differs(labelsOf(s.vdoc), labelsOf(before?.vdoc)), from: 'vdoc' });
  }
  if (s.vdoc?.invoices || before?.vdoc?.invoices) {
    const invoicesOf = (v) => (v?.invoices ? [v.invoices.table, v.invoices.poColumn, v.invoices.linkColumn, ...Object.values(v.invoices.payments || {})].join(' · ') : '');
    const all = (v) => JSON.stringify(v?.invoices || null);
    row(t('org.k.vdocInvoices'), invoicesOf(s.vdoc) || '—', 'vdoc-invoices', { sub: true, changed: !!before && all(s.vdoc) !== all(before.vdoc), sensitive: true, from: 'vdoc' });
  }
  // The PO's e-mail to the supplier (1.101): where it is sent from, the translation tool, the ready messages.
  if (s.vdoc?.mail || before?.vdoc?.mail) {
    const all = (v) => JSON.stringify(v?.mail || null);
    const changed = !!before && all(s.vdoc) !== all(before.vdoc);
    row(t('org.k.vdocMail'), mailSettingsText(s.vdoc) || '—', 'vdoc-mail', { sub: true, changed, sensitive: changed && sensitiveOrgChanges(before, s).includes('vdoc.mail'), from: 'vdoc' });
  }
  if (s.lineLists.length || before?.lineLists?.length) {
    row(t('org.k.lists'), s.lineLists.length ? listsBox(s, ids) : '—', 'lists', { changed: !!before && listsOf(s) !== listsOf(before), from: 'lineLists' });
  }
  // The receipts' defaults (1.69): what applies until each user chooses (Settings & help → Receipts).
  if (s.receipts || before?.receipts) {
    const r = s.receipts || {};
    const b = before?.receipts || {};
    row(t('org.k.receipts'), s.receipts ? t('org.receiptsText') : '—', 'receipts', { changed: differs(JSON.stringify(r), JSON.stringify(b)) && !!before, from: 'receipts' });
    const month = (m) => dateFormat(localeOf(getLanguage()), { month: 'long' }).format(new Date(2026, m - 1, 1));
    const day = (d) => dayOfMonthText(d, getLanguage());
    const values = {
      fiscalYearStart: (v) => month(v),
      yearEndDay: (v) => (v === 0 ? t('st.yearEndLast') : t('st.yearEndOpt', { n: day(v) })),
      validationDay: (v) => t('st.validationDayOpt', { n: day(v) }),
      askReason: (v) => t(v ? 'org.askReason.yes' : 'org.askReason.no'),
      dayRateRange: (v) => t('org.dayRateRange', { min: displayNumber(v.min, getLanguage()), max: displayNumber(v.max, getLanguage()) }),
    };
    for (const field of Object.keys(values)) {
      if (r[field] == null && b[field] == null) continue;
      row(t(`org.f.receipts.${field}`), r[field] == null ? '—' : values[field](r[field]), `receipts-${field}`, { sub: true, changed: differs(JSON.stringify(r[field] ?? ''), JSON.stringify(b[field] ?? '')) });
    }
  }
  // Budgets (1.80): how budget line IDs are recognized on PO lines.
  if (s.budgets || before?.budgets) {
    const g = s.budgets || {};
    const b = before?.budgets || {};
    row(t('org.k.budgets'), s.budgets ? t('org.budgetsText') : '—', 'budgets', { changed: differs(JSON.stringify(g), JSON.stringify(b)) && !!before, from: 'budgets' });
    const fields = [
      ['pattern', g.lineRef?.pattern, b.lineRef?.pattern], ['searchLabels', g.lineRef?.searchLabels, b.lineRef?.searchLabels],
    ];
    for (const [field, v, w] of fields) {
      if ((v == null || v === '') && (w == null || w === '')) continue;
      const shown = field === 'searchLabels' ? t(v ? 'org.searchLabels.yes' : 'org.searchLabels.no') : v || '—';
      row(t(`org.f.budgets.${field}`), shown, `budgets-${field}`, { sub: true, changed: differs(String(v ?? ''), String(w ?? '')) });
    }
  }
  // The invoice capture services an invoice's file may be opened in (1.81): a change of their sites is sensitive.
  if (s.invoiceLinks?.length || before?.invoiceLinks?.length) {
    const text = (list) => (list || []).map((l) => t('org.v.invoiceLinks', { name: l.name, hosts: l.hosts.join(', '), path: l.pathPrefix })).join(' · ');
    const v = text(s.invoiceLinks);
    row(t('org.k.invoiceLinks'), v || '—', 'invoice-links', { changed: differs(v, text(before?.invoiceLinks)), sensitive: true, from: 'invoiceLinks' });
  }
  // The article guide (1.88): what it is, for which companies, and to read in full.
  if (s.articleGuide || before?.articleGuide) {
    const g = s.articleGuide;
    const guideOf = (x) => JSON.stringify(x ? exportOrgSettings(x).articleGuide ?? null : null);
    const v = g ? [articleGuideText(g), ' ', guideButton(() => openArticleGuide(g, { labels: guideLabels(s) }), { testId: `${ids}ag-open`, cls: 'link-btn ag-link' })] : '—';
    row(t('org.k.articleGuide'), v, 'article-guide', { changed: !!before && guideOf(s) !== guideOf(before), from: 'articleGuide' });
  }
  // The attributes of POs (1.97).
  if (s.attributes || before?.attributes) {
    const of = (x) => JSON.stringify(x ? exportOrgSettings(x).attributes ?? null : null);
    row(t('org.k.attributes'), s.attributes ? attributesText(s.attributes) : '—', 'attributes', { changed: !!before && of(s) !== of(before), from: 'attributes' });
  }
  rows.push(...companionRows(s, { ids, before }));
  // The services (1.74): what each may do, and what these settings change in them.
  rows.push(...serviceRows(s, { ids, before }));
  if (s.revision != null || before?.revision != null) row(t('org.k.revision'), s.revision != null ? String(s.revision) : '—', 'revision', { changed: differs(String(s.revision ?? ''), String(before?.revision ?? '')), from: 'revision' });
  row(t('org.k.sources'), sourcesBox(s, { ids }), 'source');
  return rows;
}

// The companion service of the settings (format 2, 1.69), as .kv rows: its name and address, its API's path, its sign-in
// (kept, not used yet), its features and its scope; what these settings would change marked. Nothing is sent to it: PO
// Boost exchanges files with it for now, and asks for no access to its site.
export function companionRows(s, { ids, before = null } = {}) {
  // A companion block that is a service's legacy alias (1.74): that service's rows say all of it, once.
  const c = companionAlias(s) ? null : s.companion;
  const b = companionAlias(before) ? null : before?.companion || null;
  if (!c && !b) return [];
  if (!c && companionAlias(s)) return [];
  const rows = [];
  const row = (k, v, id, { sub = false, changed = false, sensitive = false } = {}) => rows.push(
    h('div', { class: sub ? 'k sub' : 'k' }, k, changed ? [' ', h('span', { class: `org-changed${sensitive ? ' sensitive' : ''}`, 'data-testid': `${ids}changed`, 'data-sensitive': sensitive ? 'true' : null }, t(sensitive ? 'org.changedSensitive' : 'org.changed'))] : null),
    h('div', { class: `v${sub ? ' sub' : ''}${changed ? ' changed' : ''}${changed && sensitive ? ' sensitive' : ''}`, 'data-testid': `${ids}${id}`, 'data-changed': changed ? 'true' : null }, v));
  const differs = (a, x) => !!before && JSON.stringify(a ?? null) !== JSON.stringify(x ?? null);
  if (!c) {
    row(t('org.k.companion'), t('org.companionNone'), 'companion', { changed: true });
    return rows;
  }
  row(t('org.k.companion'), `${c.name} · ${new URL(c.url).host}`, 'companion', { changed: differs([c.name, c.url], b && [b.name, b.url]) });
  row(t('org.f.companion.url'), c.url, 'companion-url', { sub: true, changed: differs(c.url, b?.url), sensitive: true });
  row(t('org.f.companion.apiBase'), c.apiBase, 'companion-api', { sub: true, changed: differs(c.apiBase, b?.apiBase) });
  const on = Object.entries(c.features).filter(([, v]) => v).map(([k]) => t(`org.feature.${k}`));
  row(t('org.f.companion.features'), on.length ? on.join(', ') : t('org.companionNoFeature'), 'companion-features', { sub: true, changed: differs(c.features, b?.features), sensitive: Object.keys(c.features).some((f) => c.features[f] && !b?.features?.[f]) });
  row(t('org.f.companion.scope'), scopeBox(c, ids), 'companion-scope', { sub: true, changed: differs(c.scope, b?.scope), sensitive: true });
  rows.push(h('div', { class: 'k sub' }), h('div', { class: 'v sub muted', 'data-testid': `${ids}companion-note` }, t('org.companionNote')));
  return rows;
}

// The companion's scope (1.74: no company listed is all of the user's; no supplier listed shares nothing), each count's
// codes on hover.
function scopeBox(c, ids) {
  return scopeView(c.scope, { testId: `${ids}companion-scope-view` });
}

// The starter lists, counted; opened, each list and its values (drawn once opened: up to 200 lists of 500).
function listsBox(s, ids) {
  const body = h('div', { class: 'org-lists-body' });
  const box = h('details', {
    class: 'org-lists', 'data-testid': `${ids}lists-more`,
    ontoggle: () => {
      if (!box.open || body.firstChild) return;
      body.append(...s.lineLists.map((l) => h('div', { class: 'org-list' },
        h('div', { class: 'org-list-head' }, [t(`f.${l.field}`), `${t('f.company')} ${l.company}`, `${t('f.nature')} ${l.nature}`,
          l.category ? `${t('f.category')} ${l.category}` : '', l.subcategory ? `${t('f.subcategory')} ${l.subcategory}` : ''].filter(Boolean).join(' · ')),
        h('ul', null, ...l.items.map((it) => h('li', null, h('code', null, it.code), ' ', it.label, it.account ? h('span', { class: 'muted' }, ` · ${it.account}`) : null))))));
    },
  }, h('summary', null, listsText(s)), body);
  return box;
}
