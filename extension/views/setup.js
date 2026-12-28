// The setup (1.64): the organization settings PO Boost works with (lib/org-config.js), asked for at first start and
// changed from Settings & help, in three guided steps (1.74): how to start (the organization's settings: a file, a link
// or pasted text, an organization's page may offer "Copy settings for PO Boost"; the demo; the addresses typed in), the
// settings, then what will be used. Settings may also be added on top of those in use (lib/org-merge.js) and read again
// from their links (Check for updates). The settings are shown before they are used; the browser then asks to let PO
// Boost reach those addresses (nothing else).
import { h, icon, logo } from '../ui/dom.js';
import { openModal, toast } from '../ui/components.js';
import { t, tn, getLanguage, setLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import {
  ORG_KEY, MAX_ORG_BYTES, parseOrgSettings, storedOrgSettings, exportOrgSettings, addressOf, settingsLinkOf, isTalentiaCloud, isVdocCloud, orgOrigins,
  demoOrgSettings,
} from '../lib/org-config.js';
import { INSECURE } from '../org.js';
import { patternOf, reconcileOrigins } from '../lib/host-access.js';
import { cappedText } from '../lib/talentia/http.js';
import { dateFormat, localeOf, todayIso, displayNumber } from '../lib/format.js';
import { dayOfMonthText } from '../lib/receipt-months.js';
import { guideLabels } from '../lib/article-guide.js';
import { guideButton, openArticleGuide } from '../ui/article-guide.js';
import { serviceRows, sourceLabel, scopeView } from '../ui/services.js';
export { sourceLabel };
import { servicesOf, serviceName, serviceHost, serviceChanges, companionAlias, allows } from '../lib/services.js';
import {
  parseOrgAddition, composeOrg, addLayer, layersOf, newSource, linkSources, sensitiveOrgChanges, sameSettings, sourcesOfSection, followMovedServices,
} from '../lib/org-merge.js';
import { connectedServices, wantsPage } from '../lib/service-state.js';
import { viaTab } from '../lib/service-client.js';

const VDOC_FIELDS = ['url', 'ordersApp', 'process', 'listBlock', 'listTitle', 'tasksBlock', 'tasksTitle', 'approvedState', 'sentState', 'mailWord'];
const LOAD_TIMEOUT_MS = 15000;

const permissions = () => globalThis.chrome?.permissions;

// First start: the setup, on its own page; PO Boost starts once settings are saved.
export async function renderSetup() {
  const saved = await store.get(store.KEYS.settings, {}).catch(() => ({}));
  setLanguage(saved?.lang || (navigator.language?.startsWith('fr') ? 'fr' : 'en'));
  document.body.classList.add('setup-mode');
  document.documentElement.lang = getLanguage();
  openSetup({ first: true });
}

// The setup's dialog, guided (1.74): 1 · how to start (the organization's settings, recommended; the demo; the addresses
// typed in), 2 · the settings (a file, a link or pasted text, one at a time; or the addresses), 3 · what will be used, then
// Start. `first`: nothing to go back to (it stays until settings are saved). `current`: the settings in use (Settings &
// help), whose addresses PO Boost stops using once others are saved; with them, step 1 asks whether to replace them all
// or add settings on top (lib/org-merge.js). `candidate`: settings to show at once (Check for updates), made of
// `candidateLayers`; `failures`: the links that could not be read again then (their last settings kept).
// `byHand` (1.95): the addresses of `current`, which has nothing else, to type VDoc's into.
export function openSetup({ first = false, current = null, candidate = null, candidateLayers = null, failures = [], onSaved = null, onKept = null, byHand = false } = {}) {
  let saved = false;
  const m = openModal({ title: t('setup.title'), size: first ? 'lg welcome setup' : 'lg setup', dismissible: !first, testId: 'setup', onClose: () => { letGo(); if (!saved) onKept?.(); } });
  const canAdd = !first && !!current && !current.demo;
  let step = candidate ? 'review' : 'start';
  let action = canAdd ? 'add' : 'replace';
  let branch = 'org';
  let how = 'file';
  // The settings links that follow a service to its new site (1.89.1, lib/org-merge.js followMovedServices), said in the review.
  let moved = [];
  // Settings to review, made of `layers`: with the links on the former site of a service that moved read from its new one.
  function pend(settings, layers) {
    moved = [];
    if (settings && !settings.demo && layers && current && !current.demo) {
      const follow = followMovedServices(layers, current, settings);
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
  if (byHand && current && !current.demo) {
    [step, branch, action] = ['input', 'myself', 'replace'];
    manual = {
      name: current.name || '', talentiaUrl: current.talentia.url, signInName: current.talentia.signInName || '',
      vdoc: Object.fromEntries(VDOC_FIELDS.map((f) => [f, current.vdoc?.[f] || ''])), vdocOpen: true,
    };
  }
  let pasted = '';
  let focused = null;
  // The layers of the settings in use (lib/org-merge.js), to add on top of.
  let currentLayers = current && !current.demo ? layersOf(current, null) : [];
  const layersRead = current && !current.demo
    ? globalThis.chrome.storage.local.get(LAYERS_KEY).then((v) => { currentLayers = layersOf(current, v?.[LAYERS_KEY]); }, () => {})
    : Promise.resolve();

  // Settings not used (Back from their review, or the dialog closed) leave only the sites of those in use reachable
  // (1.64.1): a site a link's settings named is let go, once no link is being read (its site is needed until then). Those
  // saved now, which another tab may have changed since this page started (1.64.4).
  const letGo = () => Promise.allSettled([...linkReads]).then(async () => reconcileOrigins(await savedOrigins(orgOrigins(current))));

  const fileInput = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': 'setup-file-input',
    onchange: () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) loadFile(f); },
  });
  const urlInput = h('input', {
    type: 'url', class: 'input', id: 'setup-url', placeholder: 'https://', autocomplete: 'url', spellcheck: 'false', 'data-testid': 'setup-url',
    'aria-describedby': 'setup-url-help', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); loadUrl(); } },
  });

  // Which of the three steps each is, and whether the demo skipped the second.
  const STEPS = ['start', 'input', 'review'];
  const skipped = () => branch === 'demo' && action === 'replace';

  function draw() {
    m.setTitle(step === 'review' ? t('setup.review.title') : t('setup.title'));
    const body = step === 'review' ? review() : step === 'input' ? input() : start();
    m.setContent(h('div', { class: 'wl setup-body', 'data-step': step, 'data-branch': branch, 'data-action': action }, top(), steps(), problemsBox(), body, fileInput));
    // Each new step: its heading has the focus (read first by a screen reader); a redraw in the same step keeps it.
    if (focused !== step) {
      focused = step;
      queueMicrotask(() => m.el.querySelector('[data-testid="setup-step-title"]')?.focus());
    }
  }

  const top = () => h('div', { class: 'wl-top' }, logo(44),
    h('div', { class: 'grow' }, h('p', { class: 'wl-lead' }, t('setup.lead')), h('p', { class: 'wl-text' }, t(step === 'review' ? 'setup.review.text' : 'setup.text'))),
    first ? h('div', { class: 'seg', role: 'group', 'aria-label': t('st.language') }, langBtn('en', 'English'), langBtn('fr', 'Français')) : null);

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

  // 1 · 2 · 3, the current one said so (aria-current), the demo's skipped second one too.
  function steps() {
    const at = STEPS.indexOf(step);
    return h('ol', { class: 'setup-steps', 'data-testid': 'setup-steps', 'aria-label': t('setup.steps') }, ...STEPS.map((id, i) => {
      const state = i === 1 && skipped() && at === 2 ? 'skipped' : i < at ? 'done' : i === at ? 'current' : 'todo';
      return h('li', { class: `setup-step ${state}`, 'data-step': String(i + 1), 'data-state': state, 'aria-current': state === 'current' ? 'step' : null },
        h('span', { class: 'setup-step-n', 'aria-hidden': 'true' }, state === 'done' ? icon('check', { size: 12 }) : String(i + 1)),
        h('span', { class: 'setup-step-label' }, h('span', { class: 'sr-only' }, `${t('setup.stepN', { n: i + 1, of: STEPS.length })} `), t(`setup.step.${id}`),
          state === 'skipped' ? h('span', { class: 'sr-only' }, ` (${t('setup.skipped')})`) : null));
    }));
  }

  const stepTitle = (text, sub) => [h('h3', { class: 'setup-step-title', tabindex: '-1', 'data-testid': 'setup-step-title' }, text), sub ? h('p', { class: 'muted setup-step-sub' }, sub) : null];

  const problemsBox = () => (problems.length ? h('div', { class: 'banner bad setup-problems', role: 'alert', 'data-testid': 'setup-problems' }, icon('alert'),
    h('ul', null, ...problems.map((p) => h('li', null, problemText(p))))) : null);

  const foot = (...buttons) => h('div', { class: 'modal-foot setup-foot' }, ...buttons);
  const backBtn = (to) => h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-back', disabled: busy, onclick: () => go(to) }, icon('arrowLeft', { size: 16 }), t('setup.back'));
  const nextBtn = (onclick, label = t('setup.next')) => h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-next', disabled: busy, onclick },
    label, icon('chevronRight', { size: 16 }));

  function go(to) {
    problems = [];
    if (to !== 'review') { pending = null; pendingLayers = null; moved = []; }
    step = to;
    draw();
    if (to !== 'review') letGo();
  }

  // ---- 1 · how to start
  function start() {
    const choice = (id, iconName, { badge = null } = {}) => h('button', {
      type: 'button', class: `wl-choice setup-choice${branch === id ? ' selected' : ''}`, 'data-choice': id, 'data-testid': `setup-choice-${id}`,
      'aria-pressed': String(branch === id), 'aria-describedby': `setup-choice-${id}-text`, disabled: busy,
      onclick: () => { branch = id; next(); },
    },
    badge ? h('span', { class: 'chip ok setup-badge' }, badge) : null,
    h('span', { class: 'wl-choice-head' }, h('span', { class: 'wl-icon' }, icon(iconName, { size: 20 })), h('span', { class: 'setup-choice-title' }, t(`setup.choice.${id}`))),
    h('span', { class: 'wl-plus', id: `setup-choice-${id}-text` }, t(`setup.choice.${id}.text`)));
    const actions = canAdd ? h('div', { class: 'setup-actions', role: 'radiogroup', 'aria-labelledby': 'setup-action-label' },
      h('div', { class: 'k', id: 'setup-action-label' }, t('setup.action')),
      ...['add', 'replace'].map((id) => h('label', { class: `setup-action${action === id ? ' selected' : ''}`, 'data-testid': `setup-action-${id}` },
        h('input', { type: 'radio', name: 'setup-action', value: id, checked: action === id || null, onchange: () => { action = id; draw(); } }),
        h('span', null, h('b', null, t(`setup.action.${id}`)), h('span', { class: 'muted' }, t(`setup.action.${id}.text`)))))) : null;
    const choices = action === 'add'
      ? h('p', { class: 'banner info setup-add-note', 'data-testid': 'setup-add-note' }, icon('info'), h('span', { class: 'grow' }, t('setup.addNote')))
      : h('div', { class: 'wl-choices setup-choices' },
        choice('org', 'file', { badge: t('setup.recommended') }), choice('demo', 'sparkles'), choice('myself', 'edit'));
    return h('div', { class: 'setup-start' },
      ...stepTitle(canAdd ? t('setup.q.change') : t('setup.q.start')),
      actions, choices,
      h('p', { class: 'wl-foot' }, icon('info', { size: 14 }), h('span', null, t('setup.foot'))),
      foot(nextBtn(() => next())));
  }

  function next() {
    if (busy) return;
    if (action === 'replace' && branch === 'demo') return void startDemo();
    if (action === 'add') branch = 'org';
    go('input');
  }

  // ---- 2 · the settings
  function input() {
    if (branch === 'myself') return manualForm();
    const seg = h('div', { class: 'seg setup-how', role: 'group', 'aria-label': t('setup.how') }, ...['file', 'url', 'paste'].map((id) => h('button', {
      type: 'button', 'aria-pressed': String(how === id), 'data-testid': `setup-how-${id}`, disabled: busy,
      onclick: () => { if (how === id) return; how = id; problems = []; draw(); m.el.querySelector(`[data-testid="setup-how-${id}"]`)?.focus(); },
    }, icon({ file: 'file', url: 'globe', paste: 'clipboard' }[id], { size: 14 }), t(`setup.how.${id}`))));
    let box;
    let onNext;
    if (how === 'file') {
      // One way to choose it (the button below), or dropped here.
      box = h('div', { class: 'setup-drop', 'data-testid': 'setup-drop', ondragover: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }, ondrop: onDrop },
        icon('upload', { size: 22 }), h('p', { class: 'help' }, t('setup.file.text')), h('span', { class: 'muted' }, t('setup.file.dropHere')));
      onNext = () => fileInput.click();
    } else if (how === 'url') {
      box = h('div', { class: 'field' }, h('label', { for: 'setup-url' }, t('setup.url.label')), urlInput,
        h('div', { class: 'help', id: 'setup-url-help' }, t(action === 'add' ? 'setup.url.textAdd' : 'setup.url.text')));
      onNext = loadUrl;
    } else {
      // Pasted (1.74): the same parser and review as a file's.
      const pasteBox = h('textarea', {
        class: 'input setup-paste', id: 'setup-paste-text', rows: 8, spellcheck: 'false', autocomplete: 'off', 'data-testid': 'setup-paste', placeholder: '{ "format": "po-boost-organization", … }',
        'aria-describedby': 'setup-paste-help',
      });
      pasteBox.value = pasted;
      pasteBox.addEventListener('input', () => { pasted = pasteBox.value; });
      box = h('div', { class: 'field' }, h('label', { for: 'setup-paste-text' }, t('setup.paste.label')), pasteBox,
        h('div', { class: 'help', id: 'setup-paste-help' }, t('setup.paste.hint')));
      onNext = () => loadText(pasted);
    }
    return h('div', { class: 'setup-input' },
      ...stepTitle(t(action === 'add' ? 'setup.q.add' : 'setup.q.org'), t(action === 'add' ? 'setup.q.addText' : 'setup.q.orgText')),
      seg, box,
      foot(backBtn('start'), nextBtn(onNext, how === 'file' ? t('setup.file.btn') : t('setup.next'))));
  }

  // The demo's settings come from its copy of Talentia, read from the package (lib/demo/engine.js).
  async function startDemo() {
    if (busy) return;
    busy = true;
    try {
      pending = demoOrgSettings(await (await import('../lib/demo/engine.js')).demoOrganization());
    } catch {
      pending = null;
    }
    busy = false;
    if (!pending) return show([{ key: 'org.err.read' }]);
    pendingLayers = null;
    moved = [];
    problems = [];
    step = 'review';
    draw();
  }

  function onDrop(e) {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) loadFile(f);
  }

  async function loadFile(file) {
    if (busy) return;
    if (file.size > MAX_ORG_BYTES) return show([{ key: 'org.err.tooLarge' }]);
    let content;
    try {
      content = await file.text();
    } catch {
      return show([{ key: 'org.err.read' }]);
    }
    await take(content, newSource('file', { label: file.name }));
  }

  // Settings pasted (1.74): as large as a file may be.
  async function loadText(value) {
    if (busy) return;
    const s = String(value ?? '');
    if (!s.trim()) return show([{ key: 'org.err.pasteEmpty' }]);
    if (new TextEncoder().encode(s).length > MAX_ORG_BYTES) return show([{ key: 'org.err.tooLarge' }]);
    await take(s, newSource('paste'));
  }

  async function loadUrl() {
    if (busy) return;
    busy = true;
    draw();
    // No await before: the browser asks for the site as the click allows (readOrgLink).
    const read = await readOrgLink(urlInput.value, { keep: orgOrigins(current), parse: action === 'add' ? parseAdded : parseBase });
    busy = false;
    if (read.problems) return show(read.problems);
    await use2(read.raw, newSource('link', { label: read.url.host, url: read.url.toString() }));
  }

  // Settings read (a file's or pasted text): whole ones to replace those in use, or some to add on top.
  async function take(content, source) {
    const read = action === 'add' ? parseAdded(content) : parseBase(content);
    if (read.problems) return show(read.problems);
    return use2(read.raw, source);
  }

  // The settings to review: these alone (Replace all), or those in use with these on top (Add on top).
  async function use2(raw, source) {
    let result;
    if (action === 'add') {
      await layersRead;
      result = addLayer(currentLayers, { source: { ...source, role: 'added' }, raw }, { insecure: INSECURE });
    } else {
      const layers = [{ source: { ...source, role: 'base', id: 'base' }, raw }];
      result = composeOrg(layers, { insecure: INSECURE });
      if (result.settings) result.layers = layers;
    }
    if (result.problems) return show(result.problems);
    problems = [];
    [pending, pendingLayers] = pend(result.settings, result.layers);
    step = 'review';
    draw();
    return undefined;
  }

  function show(list) {
    problems = list;
    busy = false;
    draw();
    m.el.querySelector('[data-testid="setup-problems"]')?.scrollIntoView?.({ block: 'nearest' });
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
    foot(backBtn('start'), h('button', { type: 'submit', class: 'btn primary', 'data-testid': 'setup-next' }, t('setup.next'), icon('chevronRight', { size: 16 }))));
  }

  function checkManual() {
    const vdocGiven = Object.values(manual.vdoc).some((v) => String(v).trim());
    const read = parseOrgSettings({
      name: manual.name, talentia: { url: manual.talentiaUrl, signInName: manual.signInName }, vdoc: vdocGiven ? manual.vdoc : null,
    }, { source: { kind: 'manual' }, insecure: INSECURE });
    if (read.problems) return void show(read.problems);
    use2(exportOrgSettings(read.settings), newSource('manual'));
  }

  // ---- 3 · shown before used
  function review() {
    const s = pending;
    const before = current && !current.demo ? current : null;
    // Every value, those that would change the settings in use marked (1.64.4); the sensitive ones in red (1.74).
    const rows = s.demo ? [h('div', { class: 'k' }, t('org.k.talentia')), h('div', { class: 'v', 'data-testid': 'setup-r-talentia' }, t('org.demo')), ...companionRows(s, { ids: 'setup-r-' }),
      ...serviceRows(s, { ids: 'setup-r-' })]
      : orgRows(s, { ids: 'setup-r-', before });
    const warnings = s.demo ? [] : [
      !isTalentiaCloud(s.talentia.url) ? t('org.warn.talentia', { host: new URL(s.talentia.url).host }) : null,
      s.vdoc && !isVdocCloud(s.vdoc.url) ? t('org.warn.vdoc', { host: new URL(s.vdoc.url).host }) : null,
    ].filter(Boolean);
    const sensitive = before ? [...sensitiveOrgChanges(before, s), ...serviceChanges(before, s).filter((c) => c.sensitive).map((c) => `services.${c.id}`)] : [];
    const changing = !!before && !sameSettings(before, s);
    const primary = s.demo ? t('setup.demo.use') : current ? t('setup.apply') : t('setup.start');
    return h('div', { class: 'setup-review', 'data-testid': 'setup-review' },
      ...stepTitle(t('setup.q.review')),
      summary(s),
      failures.length ? h('div', { class: 'banner warn', role: 'status', 'data-testid': 'setup-failures' }, icon('alert'),
        h('ul', { class: 'grow' }, ...failures.map((f) => h('li', null, t('org.updateFailed', { source: sourceLabel(f.source) }), ' ', f.problems.map(problemText).join(' '))))) : null,
      before && !changing ? h('div', { class: 'banner info', 'data-testid': 'setup-same' }, icon('info'), h('span', { class: 'grow' }, t('setup.same'))) : null,
      sensitive.length ? h('div', { class: 'banner bad', role: 'alert', 'data-testid': 'setup-sensitive' }, icon('alert'),
        h('span', { class: 'grow' }, tn('setup.sensitive', sensitive.length))) : null,
      moved.length ? h('div', { class: 'banner info', role: 'status', 'data-testid': 'setup-moved' }, icon('info'),
        h('ul', { class: 'grow' }, ...moved.map((x) => h('li', { 'data-testid': 'setup-moved-link' },
          t('setup.movedLink', { service: movedName(s, x.service), from: x.from, to: x.to }))))) : null,
      h('details', { class: 'setup-details', 'data-testid': 'setup-details', open: changing || null },
        h('summary', null, t(changing ? 'setup.details.changes' : 'setup.details')), h('div', { class: 'kv' }, ...rows)),
      ...warnings.map((w) => h('div', { class: 'banner warn', 'data-testid': 'setup-warning' }, icon('alert'), h('div', { class: 'grow' }, w))),
      h('p', { class: 'wl-foot' }, icon(s.demo ? 'info' : 'shield', { size: 14 }), h('span', null, s.demo ? t('setup.demo.note') : t('setup.permission', { hosts: orgOrigins(s).map((o) => new URL(o).host).join(', ') }))),
      foot(
        candidate && !first ? null : backBtn(s.demo ? 'start' : 'input'),
        // Settings in use (1.74): kept as they are, nothing changed.
        current && !first ? h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-keep', disabled: busy, onclick: () => m.close() }, t('setup.keep')) : null,
        h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-use', disabled: busy, onclick: use }, icon('check', { size: 16 }), primary)));
  }

  const movedName = (s, id) => { const x = servicesOf(s).find((y) => y.id === id); return x ? serviceName(x, getLanguage()) : id; };

  // What will be used, in a few lines: the organization, Talentia, VDoc, the services, the receipts' defaults, the lists.
  function summary(s) {
    const lang = getLanguage();
    const item = (id, k, v) => [h('div', { class: 'k' }, k), h('div', { class: 'v', 'data-testid': `setup-s-${id}` }, v)];
    if (s.demo) {
      return h('div', { class: 'kv setup-summary', 'data-testid': 'setup-summary' }, ...item('talentia', t('org.k.talentia'), t('org.demo')),
        ...item('services', t('setup.s.services'), servicesOf(s).map((x) => serviceName(x, lang)).join(', ') || t('setup.s.none')));
    }
    const list = servicesOf(s);
    return h('div', { class: 'kv setup-summary', 'data-testid': 'setup-summary' },
      ...item('name', t('org.k.name'), s.name || '—'),
      ...item('talentia', t('org.k.talentia'), `${s.talentia.url} · ${s.talentia.signInName}`),
      ...item('vdoc', t('org.k.vdoc'), s.vdoc ? s.vdoc.url : t('org.vdocNone')),
      ...item('services', t('setup.s.services'), list.length ? list.map((x) => `${serviceName(x, lang)} (${serviceHost(x)})`).join(', ') : t('setup.s.none')),
      ...item('receipts', t('org.k.receipts'), s.receipts ? t('setup.s.receiptsSet', { n: Object.keys(s.receipts).length }) : t('setup.s.receiptsNone')),
      ...item('lists', t('org.k.lists'), s.lineLists.length ? listsText(s) : t('setup.s.none')),
      ...(s.articleGuide ? item('article-guide', t('org.k.articleGuide'), articleGuideText(s.articleGuide)) : []),
      ...item('made', t('setup.s.sources'), sourcesBox(s, { ids: 'setup-s-' })));
  }

  // Saved once the browser lets PO Boost reach the addresses (asked as the click allows); the page then starts with them.
  // The dialog stays open meanwhile (closing it lets go of the sites being asked for).
  async function use() {
    if (busy || !pending) return;
    const s = pending;
    busy = true;
    m.setDismissible(false);
    const origins = s.demo ? [] : orgOrigins(s);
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
    // Another Talentia (1.66): the POs PO Boost kept of the one before are not its (the ledger, in all its keys), nor its
    // people's names (lib/people.js), nor the owners its texts gave (KEYS.ownerCache; those kept in this browser only,
    // the user's own, stay).
    const before = storedOrgSettings((await globalThis.chrome.storage.local.get(ORG_KEY).catch(() => ({})))?.[ORG_KEY], { insecure: INSECURE });
    try {
      // The settings, and the layers they are made of (1.74: to add on top of, and read again from their links).
      if (s.demo || !pendingLayers) {
        await globalThis.chrome.storage.local.set({ [ORG_KEY]: s });
        await globalThis.chrome.storage.local.remove(LAYERS_KEY);
      } else await globalThis.chrome.storage.local.set({ [ORG_KEY]: s, [LAYERS_KEY]: pendingLayers });
    } catch {
      return fail('org.err.save');
    }
    // The Talentia those were kept for is remembered (DATA_ORIGIN_KEY), the demo in between or not: organization A, the
    // demo, then organization B clears A's too.
    const kept = (await globalThis.chrome.storage.local.get(DATA_ORIGIN_KEY).catch(() => ({})))?.[DATA_ORIGIN_KEY] || null;
    const keptFor = kept || (before && !before.demo ? before.talentia.url : null);
    if (!s.demo) {
      if (keptFor && keptFor !== s.talentia.url) {
        await globalThis.chrome.storage.local.remove([...store.LEDGER_STORAGE_KEYS, store.KEYS.people, store.KEYS.peopleRead, store.KEYS.ownerCache, store.KEYS.exportCache]).catch(() => {});
      }
      await globalThis.chrome.storage.local.set({ [DATA_ORIGIN_KEY]: s.talentia.url }).catch(() => {});
    } else if (!kept && keptFor) {
      await globalThis.chrome.storage.local.set({ [DATA_ORIGIN_KEY]: keptFor }).catch(() => {});
    }
    // Every other site is let go: those of the settings no longer used, and any a settings link left (1.64.1). Those saved
    // now too, should another tab have saved others since (1.64.4).
    await reconcileOrigins([...new Set([...origins, ...(await savedOrigins(origins))])]);
    saved = true;
    await Promise.resolve(onSaved?.()).catch(() => {});
    if (!first) toast(t('setup.saved'), 'ok', 4000);
    // A service added that works through its site (1.75): PO Boost asked there now, as a click of its own allows (it can
    // be declined, and asked later from Settings & help → Services).
    const added = connectedServices(s).filter((x) => wantsPage(x) && !connectedServices(before).some((y) => y.origin === x.origin));
    const missing = [];
    for (const x of added) if (!(await permissions()?.contains({ origins: [patternOf(x.origin)] }).catch(() => false))) missing.push(x);
    if (missing.length) return connectStep(missing);
    location.reload();
    return undefined;
  }

  // "Allow PO Boost on {host}?" for the services just added: Allow (the browser asks), or Later. Then PO Boost starts again.
  function connectStep(list) {
    busy = false;
    m.setDismissible(false);
    const names = list.map((x) => serviceName(x, getLanguage())).join(', ');
    const hosts = list.map((x) => serviceHost(x)).join(', ');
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

  draw();
  return m;
}

// The layers the settings in use are made of (1.74, lib/org-merge.js): each source's settings, to add on top of and to
// read again from their links. Never in backups (as the settings).
export const LAYERS_KEY = 'orgLayers';

// Whole settings read (a file's, a link's, pasted, typed in): { raw } as a settings file holds them, or { problems }. Those
// that name no Talentia (only services, say) are said to be added on top.
export function parseBase(content) {
  const read = parseOrgSettings(content, { insecure: INSECURE });
  if (read.settings) return { raw: exportOrgSettings(read.settings) };
  const part = parseOrgAddition(content);
  if (part.raw && part.raw.talentia == null) return { problems: [{ key: 'org.err.partialBase' }] };
  return read;
}
// Settings to add on top: { raw } or { problems }.
export const parseAdded = (content) => parseOrgAddition(content);

// "Check for updates" (Settings & help → Organization, 1.74): every link the settings were made of read again, in order
// (the base, then those added), the browser asked once for their sites as the click allows (no await before); a link that
// fails keeps its last settings and is named. Resolves to { settings, layers, failures } (settings: the result, merged
// and checked) or { problems }.
// `silent` (1.76: when a service's request opens PO Boost): nothing asked of the browser; a link whose site PO Boost may
// not reach now is left as it is.
export function checkForUpdates(org, { silent = false } = {}) {
  const links = linkSources(org);
  const origins = [...new Set(links.map((l) => settingsLinkOf(l.url, { insecure: INSECURE }).url).filter((u) => u && u.protocol === 'https:').map((u) => u.origin))];
  let asked = Promise.resolve(true);
  if (silent && origins.length) asked = Promise.resolve(permissions()?.contains({ origins: origins.map(patternOf) })).then((v) => v === true, () => false);
  // Asked at once, in the click's own task: before any await.
  else if (origins.length) {
    try {
      asked = Promise.resolve(permissions().request({ origins: origins.map(patternOf) })).catch(() => false);
    } catch {
      asked = Promise.resolve(false);
    }
  }
  const run = (async () => {
    const granted = await asked;
    const layers = layersOf(org, (await globalThis.chrome.storage.local.get(LAYERS_KEY).catch(() => ({})))?.[LAYERS_KEY]);
    const keep = [...orgOrigins(org), ...origins];
    const failures = [];
    const next = [];
    for (const layer of layers) {
      if (layer.source.kind === 'service' && layer.source.url) {
        // Settings a service gave (1.75): read again through its own signed-in tab, never anonymously.
        const sv = connectedServices(org).find((x) => x.id === layer.source.service);
        if (sv && !allows(sv, 'settingsRefresh')) {
          failures.push({ source: layer.source, problems: [{ key: 'org.refreshOff' }] });
          next.push(layer);
          continue;
        }
        const answer = sv ? await viaTab(sv, { method: 'GET', path: layer.source.url, max: 512 * 1024 }) : { problem: { key: 'svc.err.noTab' } };
        const read = answer.problem ? { problems: [{ key: answer.problem.key, params: { service: sv ? serviceName(sv, getLanguage()) : layer.source.label, status: answer.status ?? '' } }] } : parseAdded(answer.text || '');
        if (read.problems) {
          failures.push({ source: layer.source, problems: read.problems });
          next.push(layer);
        } else next.push({ source: { ...layer.source, at: new Date().toISOString() }, raw: read.raw });
        continue;
      }
      if (layer.source.kind !== 'link' || !layer.source.url) { next.push(layer); continue; }
      const read = await readOrgLink(layer.source.url, { keep, parse: layer.source.role === 'base' ? parseBase : parseAdded, asked: granted });
      if (read.problems) {
        failures.push({ source: layer.source, problems: read.problems });
        next.push(layer);
      } else next.push({ source: { ...layer.source, at: new Date().toISOString() }, raw: read.raw });
    }
    // The links' sites let go again, but those the settings need.
    const needed = new Set(await savedOrigins(orgOrigins(org)));
    const extra = origins.filter((o) => !needed.has(o));
    if (extra.length) await permissions()?.remove({ origins: extra.map(patternOf) }).catch(() => {});
    const result = composeOrg(next, { insecure: INSECURE });
    if (result.problems) return { problems: result.problems, failures };
    return { settings: result.settings, layers: next, failures };
  })();
  return run;
}

// Check for updates, then the review of what changes (Settings & help → Organization and the popup about settings not set
// up, 1.95): call it in the click's own task, checkForUpdates asks the browser at once. `review`: called before it opens.
export async function reviewUpdates(org, { review = () => {} } = {}) {
  const read = await checkForUpdates(org);
  const failed = (read.failures || []).map((f) => `${t('org.updateFailed', { source: sourceLabel(f.source) })} ${f.problems.map(problemText).join(' ')}`);
  if (read.problems) return void toast([...failed, ...read.problems.map(problemText)].join(' '), 'bad', 9000);
  if (sameSettings(read.settings, org)) return void toast([t('org.upToDate'), ...failed].join(' '), failed.length ? 'bad' : 'info', failed.length ? 9000 : 5000);
  review();
  openSetup({ current: org, candidate: read.settings, candidateLayers: read.layers, failures: read.failures });
}

// The Talentia address the POs, names and owners kept in this browser were read from (never in backups).
const DATA_ORIGIN_KEY = 'orgDataOrigin';

// Settings links being read: the sites they need stay reachable until they are read.
const linkReads = new Set();

// The origins of the settings saved in this browser now, which another tab may have changed since this page read them
// (1.64.4); `fallback` when they cannot be read.
async function savedOrigins(fallback = []) {
  try {
    const saved = (await globalThis.chrome.storage.local.get(ORG_KEY))?.[ORG_KEY] ?? null;
    const s = storedOrgSettings(saved, { insecure: INSECURE });
    // The services' sites (1.75) the user allowed stay too, as long as the settings name them.
    return [...orgOrigins(s), ...connectedServices(s).map((x) => x.origin)];
  } catch {
    return fallback;
  }
}

// A settings file at a link: read once the browser let PO Boost reach that site (asked first, as the click that called
// this allows: no await may come before; or `asked`, the answer of a request already made for several links), with the
// user's own session there (an intranet page). Never a page of Talentia's or VDoc's applications, and never past a
// redirect (1.64.4, lib/org-config.js settingsLinkOf): such a request could change data there, sent as the user. The site
// is let go again unless the settings read, `keep` (the origins of the settings in use) or those saved meanwhile name it.
// `parse(text)`: { raw } or { problems } (parseBase, whole settings; parseAdded, settings to add on top). Resolves to
// { raw, url } or { problems }.
export function readOrgLink(raw, { keep = [], parse = parseBase, asked = null } = {}) {
  const read = readLink(raw, keep, parse, asked);
  linkReads.add(read);
  const done = () => linkReads.delete(read);
  read.then(done, done);
  return read;
}

async function readLink(raw, keep, parse, asked) {
  const { url, problem } = settingsLinkOf(raw, { insecure: INSECURE });
  if (problem) return { problems: [problem] };
  let granted = false;
  try {
    granted = INSECURE && url.protocol === 'http:' ? true : asked != null ? asked === true : await permissions().request({ origins: [patternOf(url.origin)] });
  } catch {
    granted = false;
  }
  if (!granted) return { problems: [{ key: 'org.err.urlPermission', params: { host: url.host } }] };
  let result;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LOAD_TIMEOUT_MS);
    // A redirect is not followed (1.64.4): its target could be any page. 'manual' rather than 'error', to say so.
    // The timeout covers the body too, and the body is read up to MAX_ORG_BYTES only (1.81), with or without Content-Length.
    const text = await (async () => {
      const res = await fetch(url.toString(), { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: ctrl.signal });
      if (res.type === 'opaqueredirect' || res.redirected || (res.url && new URL(res.url).origin !== url.origin)) throw Object.assign(new Error('redirect'), { redirect: true });
      if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
      return cappedText(res, MAX_ORG_BYTES);
    })().finally(() => clearTimeout(timer));
    if (text == null) throw Object.assign(new Error('large'), { large: true });
    result = parse(text);
    if (result.raw) result.url = url;
  } catch (err) {
    result = {
      problems: [err?.redirect ? { key: 'org.err.urlRedirect' } : err?.large ? { key: 'org.err.tooLarge' } : [401, 403].includes(err?.status) ? { key: 'org.err.signIn', params: { status: err.status } } : err?.status ? { key: 'org.err.fetch', params: { status: err.status } } : { key: 'org.err.fetchNet' }],
    };
  }
  const named = result.raw ? [result.raw.talentia?.url, result.raw.vdoc?.url].filter((o) => typeof o === 'string') : [];
  const needed = [...keep, ...named];
  if (url.protocol === 'https:' && !needed.includes(url.origin) && !(await savedOrigins(keep)).includes(url.origin)) {
    await permissions()?.remove({ origins: [patternOf(url.origin)] }).catch(() => {});
  }
  return result;
}

// A problem of the settings as the user reads it (a field by its label).
export const problemText = (p) => t(p.key, { ...(p.params || {}), path: p.path || '', ...(p.params?.field ? { field: t(`org.f.vdoc.${p.params.field}`) } : {}) });

const listsText = (s) => tn('org.lists', s.lineLists.length, { values: s.lineLists.reduce((n, l) => n + l.items.length, 0) });



// The sources settings are made of (1.74): one line each, its role (the base, or added on top), where it came from and
// when (yyyy-MM-dd), and whether it can be read again.
export function sourcesBox(s, { ids } = {}) {
  const list = s.sources?.length ? s.sources : [{ id: 'base', role: 'base', ...(s.source || {}), kind: s.source?.kind === 'url' ? 'link' : s.source?.kind }];
  // Numbered (1.74.1): "1. Base: file a.json · 2026-12-06", and whether it can be read again.
  const what = (src) => {
    const kind = src.kind === 'url' ? 'link' : src.kind;
    return t(`org.src.what.${['file', 'link', 'paste', 'manual', 'demo', 'build', 'service'].includes(kind) ? kind : 'manual'}`, { name: src.label || '', url: src.url || '' });
  };
  const day = (iso) => (iso && !Number.isNaN(Date.parse(iso)) ? todayIso(new Date(iso)) : '');
  const note = (src) => t(`org.src.note.${src.kind === 'link' || src.kind === 'url' ? 'link' : src.kind === 'service' ? 'service' : src.kind === 'file' ? 'file' : src.kind === 'paste' ? 'paste' : 'other'}`, { name: src.label || '' });
  return h('ol', { class: 'org-sources', 'data-testid': `${ids}sources` }, ...list.map((src, i) => h('li', { 'data-testid': `${ids}source-item`, 'data-id': src.id, 'data-kind': src.kind },
    h('span', { 'data-testid': `${ids}source-line` }, `${i + 1}. `, t(src.role === 'added' ? 'org.src.line.added' : 'org.src.line.base', { what: what(src) }), day(src.at) ? ` · ${day(src.at)}` : ''),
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
// An article guide in a line (1.88): its title, how many articles, its source, its companies.
const articleGuideText = (g) => [g.title, tn('ag.count', g.articles.length), g.source ? t('ag.source', { source: g.source }) : null,
  g.companies.length ? t('ag.companies', { list: g.companies.join(', ') }) : t('ag.allCompanies')].filter(Boolean).join(' · ');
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
  // Budgets (1.80): how budget line IDs are recognised on PO lines.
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
  row(t('org.f.companion.features'), on.length ? on.join(', ') : t('org.companionNoFeature'), 'companion-features', { sub: true, changed: differs(c.features, b?.features) });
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
