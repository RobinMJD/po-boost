// The setup (1.64): the organization settings PO Boost works with (lib/org-config.js), asked for at first start and
// changed from Settings & help. Four ways in: a settings file, a link to one, the addresses typed in, or the demo. The
// settings are shown before they are used; the browser then asks to let PO Boost reach those addresses (nothing else).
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
import { dateFormat, localeOf } from '../lib/format.js';
import { dayOfMonthText } from '../lib/receipt-months.js';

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

// The setup's dialog. `first`: nothing to go back to (it stays until settings are saved). `current`: the settings in use
// (Settings & help), whose addresses PO Boost stops using once others are saved. `candidate`: settings to show at once
// (loaded again from their link).
export function openSetup({ first = false, current = null, candidate = null } = {}) {
  const m = openModal({ title: t('setup.title'), size: first ? 'lg welcome setup' : 'lg setup', dismissible: !first, testId: 'setup', onClose: () => letGo() });
  let step = candidate ? 'review' : 'choose';
  let pending = candidate;
  let problems = [];
  let busy = false;
  let manual = null;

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
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); loadUrl(); } },
  });

  function draw() {
    m.setTitle(step === 'review' ? t('setup.review.title') : step === 'manual' ? t('setup.manual.title') : t('setup.title'));
    const body = step === 'review' ? review() : step === 'manual' ? manualForm() : choose();
    m.setContent(h('div', { class: 'wl setup-body', 'data-step': step }, top(), problemsBox(), body, fileInput));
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

  const problemsBox = () => (problems.length ? h('div', { class: 'banner bad setup-problems', role: 'alert', 'data-testid': 'setup-problems' }, icon('alert'),
    h('ul', null, ...problems.map((p) => h('li', null, problemText(p))))) : null);

  // ---- the four ways in
  function choose() {
    const card = (id, iconName, ...rest) => h('section', { class: `wl-choice setup-choice${id === 'file' ? ' main' : ''}`, 'data-choice': id, 'aria-labelledby': `setup-${id}` },
      h('div', { class: 'wl-choice-head' }, h('span', { class: 'wl-icon' }, icon(iconName, { size: 20 })), h('h3', { id: `setup-${id}` }, t(`setup.${id}.title`))),
      h('p', { class: 'wl-plus' }, t(`setup.${id}.text`)), ...rest);
    const fileCard = card('file', 'file',
      h('div', { class: 'setup-drop', 'data-testid': 'setup-drop', ondragover: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }, ondrop: onDrop },
        h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-file', autofocus: true, disabled: busy, onclick: () => fileInput.click() }, icon('upload', { size: 16 }), t('setup.file.btn')),
        h('span', { class: 'muted' }, t('setup.file.drop'))));
    const urlCard = card('url', 'globe',
      h('label', { class: 'sr-only', for: 'setup-url' }, t('setup.url.label')),
      h('div', { class: 'setup-row' }, urlInput, h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-url-load', disabled: busy, onclick: loadUrl }, t('setup.url.btn'))));
    const manualCard = card('manual', 'edit',
      h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-manual', disabled: busy, onclick: () => { problems = []; step = 'manual'; draw(); } }, t('setup.manual.btn')));
    const demoCard = card('demo', 'sparkles',
      h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-demo', disabled: busy, onclick: startDemo }, t('setup.demo.btn')));
    return h('div', null,
      h('div', { class: 'wl-choices setup-choices' }, fileCard, urlCard, manualCard, demoCard),
      h('p', { class: 'wl-foot' }, icon('info', { size: 14 }), h('span', null, t('setup.foot'))));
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
    problems = [];
    step = 'review';
    draw();
    m.el.querySelector('[data-testid="setup-use"]')?.focus();
  }

  function onDrop(e) {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) loadFile(f);
  }

  async function loadFile(file) {
    if (busy) return;
    if (file.size > MAX_ORG_BYTES) return show([{ key: 'org.err.tooLarge' }]);
    let text;
    try {
      text = await file.text();
    } catch {
      return show([{ key: 'org.err.read' }]);
    }
    take(parseOrgSettings(text, { source: { kind: 'file', label: file.name }, insecure: INSECURE }));
  }

  async function loadUrl() {
    if (busy) return;
    busy = true;
    draw();
    // No await before: the browser asks for the site as the click allows (readOrgLink).
    const result = await readOrgLink(urlInput.value, { keep: orgOrigins(current) });
    busy = false;
    take(result);
  }

  function take(result) {
    if (result.problems) return show(result.problems);
    problems = [];
    pending = result.settings;
    step = 'review';
    draw();
    m.el.querySelector('[data-testid="setup-use"]')?.focus();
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
    h('div', { class: 'modal-foot setup-foot' },
      h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-back', onclick: () => { problems = []; step = 'choose'; draw(); } }, t('setup.back')),
      h('button', { type: 'submit', class: 'btn primary', 'data-testid': 'setup-check' }, t('setup.check'))));
  }

  function checkManual() {
    const vdocGiven = Object.values(manual.vdoc).some((v) => String(v).trim());
    take(parseOrgSettings({
      name: manual.name, talentia: { url: manual.talentiaUrl, signInName: manual.signInName }, vdoc: vdocGiven ? manual.vdoc : null,
    }, { source: { kind: 'manual' }, insecure: INSECURE }));
  }

  // ---- shown before used
  function review() {
    const s = pending;
    // Every value, those that would change the settings in use marked (1.64.4).
    const rows = s.demo ? [h('div', { class: 'k' }, t('org.k.talentia')), h('div', { class: 'v', 'data-testid': 'setup-r-talentia' }, t('org.demo')), ...companionRows(s, { ids: 'setup-r-' })]
      : orgRows(s, { ids: 'setup-r-', before: current && !current.demo ? current : null });
    const warnings = s.demo ? [] : [
      !isTalentiaCloud(s.talentia.url) ? t('org.warn.talentia', { host: new URL(s.talentia.url).host }) : null,
      s.vdoc && !isVdocCloud(s.vdoc.url) ? t('org.warn.vdoc', { host: new URL(s.vdoc.url).host }) : null,
    ].filter(Boolean);
    return h('div', { class: 'setup-review', 'data-testid': 'setup-review' },
      h('div', { class: 'kv' }, ...rows),
      ...warnings.map((w) => h('div', { class: 'banner warn', 'data-testid': 'setup-warning' }, icon('alert'), h('div', { class: 'grow' }, w))),
      h('p', { class: 'wl-foot' }, icon(s.demo ? 'info' : 'shield', { size: 14 }), h('span', null, s.demo ? t('setup.demo.note') : t('setup.permission', { hosts: orgOrigins(s).map((o) => new URL(o).host).join(', ') }))),
      h('div', { class: 'modal-foot setup-foot' },
        candidate && !first ? null : h('button', { type: 'button', class: 'btn', 'data-testid': 'setup-back', disabled: busy, onclick: () => { problems = []; step = 'choose'; pending = null; draw(); letGo(); } }, t('setup.back')),
        h('button', { type: 'button', class: 'btn primary', 'data-testid': 'setup-use', disabled: busy, onclick: use }, icon('check', { size: 16 }), t(s.demo ? 'setup.demo.use' : 'setup.use'))));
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
      await globalThis.chrome.storage.local.set({ [ORG_KEY]: s });
    } catch {
      return fail('org.err.save');
    }
    // The Talentia those were kept for is remembered (DATA_ORIGIN_KEY), the demo in between or not: organization A, the
    // demo, then organization B clears A's too.
    const kept = (await globalThis.chrome.storage.local.get(DATA_ORIGIN_KEY).catch(() => ({})))?.[DATA_ORIGIN_KEY] || null;
    const keptFor = kept || (before && !before.demo ? before.talentia.url : null);
    if (!s.demo) {
      if (keptFor && keptFor !== s.talentia.url) {
        await globalThis.chrome.storage.local.remove([...store.LEDGER_STORAGE_KEYS, store.KEYS.people, store.KEYS.peopleRead, store.KEYS.ownerCache]).catch(() => {});
      }
      await globalThis.chrome.storage.local.set({ [DATA_ORIGIN_KEY]: s.talentia.url }).catch(() => {});
    } else if (!kept && keptFor) {
      await globalThis.chrome.storage.local.set({ [DATA_ORIGIN_KEY]: keptFor }).catch(() => {});
    }
    // Every other site is let go: those of the settings no longer used, and any a settings link left (1.64.1). Those saved
    // now too, should another tab have saved others since (1.64.4).
    await reconcileOrigins([...new Set([...origins, ...(await savedOrigins(origins))])]);
    if (!first) toast(t('setup.saved'), 'ok', 4000);
    location.reload();
  }

  draw();
  return m;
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
    return orgOrigins(storedOrgSettings(saved, { insecure: INSECURE }));
  } catch {
    return fallback;
  }
}

// A settings file at a link: read once the browser let PO Boost reach that site (asked first, as the click that called
// this allows: no await may come before), with the user's own session there (an intranet page). Never a page of
// Talentia's or VDoc's applications, and never past a redirect (1.64.4, lib/org-config.js settingsLinkOf): such a request
// could change data there, sent as the user. The site is let go again unless the settings read, `keep` (the origins of the
// settings in use) or those saved meanwhile name it. Resolves to { settings } or { problems }.
export function readOrgLink(raw, { keep = [] } = {}) {
  const read = readLink(raw, keep);
  linkReads.add(read);
  const done = () => linkReads.delete(read);
  read.then(done, done);
  return read;
}

async function readLink(raw, keep) {
  const { url, problem } = settingsLinkOf(raw, { insecure: INSECURE });
  if (problem) return { problems: [problem] };
  let granted = false;
  try {
    granted = INSECURE && url.protocol === 'http:' ? true : await permissions().request({ origins: [patternOf(url.origin)] });
  } catch {
    granted = false;
  }
  if (!granted) return { problems: [{ key: 'org.err.urlPermission', params: { host: url.host } }] };
  let result;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LOAD_TIMEOUT_MS);
    // A redirect is not followed (1.64.4): its target could be any page. 'manual' rather than 'error', to say so.
    const res = await fetch(url.toString(), { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: ctrl.signal }).finally(() => clearTimeout(timer));
    if (res.type === 'opaqueredirect' || res.redirected || (res.url && new URL(res.url).origin !== url.origin)) throw Object.assign(new Error('redirect'), { redirect: true });
    if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_ORG_BYTES) throw Object.assign(new Error('large'), { large: true });
    result = parseOrgSettings(await res.text(), { source: { kind: 'url', label: url.host, url: url.toString() }, insecure: INSECURE });
  } catch (err) {
    result = {
      problems: [err?.redirect ? { key: 'org.err.urlRedirect' } : err?.large ? { key: 'org.err.tooLarge' } : [401, 403].includes(err?.status) ? { key: 'org.err.signIn', params: { status: err.status } } : err?.status ? { key: 'org.err.fetch', params: { status: err.status } } : { key: 'org.err.fetchNet' }],
    };
  }
  const needed = [...keep, ...(result.settings ? orgOrigins(result.settings) : [])];
  if (url.protocol === 'https:' && !needed.includes(url.origin) && !(await savedOrigins(keep)).includes(url.origin)) {
    await permissions()?.remove({ origins: [patternOf(url.origin)] }).catch(() => {});
  }
  return result;
}

// A problem of the settings as the user reads it (a field by its label).
export const problemText = (p) => t(p.key, { ...(p.params || {}), path: p.path || '', ...(p.params?.field ? { field: t(`org.f.vdoc.${p.params.field}`) } : {}) });

const listsText = (s) => tn('org.lists', s.lineLists.length, { values: s.lineLists.reduce((n, l) => n + l.items.length, 0) });

function sourceText(s) {
  const when = s.source?.at ? new Date(s.source.at) : null;
  const at = when && !Number.isNaN(when.getTime()) ? dateFormat(localeOf(getLanguage()), { day: 'numeric', month: 'short', year: 'numeric' }).format(when) : '';
  const how = { file: t('org.from.file', { name: s.source.label }), url: t('org.from.url', { url: s.source.url }), manual: t('org.from.manual'), demo: t('org.demo'), build: t('org.from.build') }[s.source?.kind] || '';
  return at ? `${how} · ${at}` : how;
}

const VDOC_NAMES = VDOC_FIELDS.filter((f) => f !== 'url');
const listsOf = (s) => JSON.stringify(exportOrgSettings(s).lineLists || []);

// The organization settings as the rows of a .kv grid, for their review and Settings & help: every VDoc name and state
// (they tell where its pages are and which POs are approved or sent) and the starter lists' values (1.64.4). `ids`: the
// test ids' prefix. `before`: the settings in use, each value these would change marked.
export function orgRows(s, { ids, before = null } = {}) {
  const rows = [];
  const row = (k, v, id, { sub = false, changed = false } = {}) => rows.push(
    h('div', { class: sub ? 'k sub' : 'k' }, k, changed ? [' ', h('span', { class: 'org-changed', 'data-testid': `${ids}changed` }, t('org.changed'))] : null),
    h('div', { class: `v${sub ? ' sub' : ''}${changed ? ' changed' : ''}`, 'data-testid': `${ids}${id}`, 'data-changed': changed ? 'true' : null }, v));
  const differs = (a, b) => !!before && (a || '') !== (b || '');
  if (s.name || before?.name) row(t('org.k.name'), s.name || '—', 'name', { changed: differs(s.name, before?.name) });
  row(t('org.k.talentia'), s.talentia.url, 'talentia', { changed: differs(s.talentia.url, before?.talentia?.url) });
  row(t('org.k.signIn'), s.talentia.signInName, 'signin', { changed: differs(s.talentia.signInName, before?.talentia?.signInName) });
  row(t('org.k.vdoc'), s.vdoc ? s.vdoc.url : t('org.vdocNone'), 'vdoc', { changed: differs(s.vdoc?.url, before?.vdoc?.url) });
  if (s.vdoc) {
    for (const f of VDOC_NAMES) row(t(`org.f.vdoc.${f}`), s.vdoc[f] || '—', `vdoc-${f}`, { sub: true, changed: differs(s.vdoc[f], before?.vdoc?.[f]) });
  }
  if (s.lineLists.length || before?.lineLists?.length) {
    row(t('org.k.lists'), s.lineLists.length ? listsBox(s, ids) : '—', 'lists', { changed: !!before && listsOf(s) !== listsOf(before) });
  }
  // The receipts' defaults (1.69): what applies until each user chooses (Settings & help → Receipts).
  if (s.receipts || before?.receipts) {
    const r = s.receipts || {};
    const b = before?.receipts || {};
    row(t('org.k.receipts'), s.receipts ? t('org.receiptsText') : '—', 'receipts', { changed: differs(JSON.stringify(r), JSON.stringify(b)) && !!before });
    const month = (m) => dateFormat(localeOf(getLanguage()), { month: 'long' }).format(new Date(2026, m - 1, 1));
    const day = (d) => dayOfMonthText(d, getLanguage());
    const values = {
      fiscalYearStart: (v) => month(v),
      yearEndDay: (v) => (v === 0 ? t('st.yearEndLast') : t('st.yearEndOpt', { n: day(v) })),
      validationDay: (v) => t('st.validationDayOpt', { n: day(v) }),
    };
    for (const field of Object.keys(values)) {
      if (r[field] == null && b[field] == null) continue;
      row(t(`org.f.receipts.${field}`), r[field] == null ? '—' : values[field](r[field]), `receipts-${field}`, { sub: true, changed: differs(String(r[field] ?? ''), String(b[field] ?? '')) });
    }
  }
  rows.push(...companionRows(s, { ids, before }));
  if (s.revision != null || before?.revision != null) row(t('org.k.revision'), s.revision != null ? String(s.revision) : '—', 'revision', { changed: differs(String(s.revision ?? ''), String(before?.revision ?? '')) });
  row(t('org.k.source'), sourceText(s), 'source');
  return rows;
}

// The companion service of the settings (format 2, 1.69), as .kv rows: its name and address, its API's path, its sign-in
// (kept, not used yet), its features and its scope; what these settings would change marked. Nothing is sent to it: PO
// Boost exchanges files with it for now, and asks for no access to its site.
export function companionRows(s, { ids, before = null } = {}) {
  const c = s.companion;
  const b = before?.companion || null;
  if (!c && !b) return [];
  const rows = [];
  const row = (k, v, id, { sub = false, changed = false } = {}) => rows.push(
    h('div', { class: sub ? 'k sub' : 'k' }, k, changed ? [' ', h('span', { class: 'org-changed', 'data-testid': `${ids}changed` }, t('org.changed'))] : null),
    h('div', { class: `v${sub ? ' sub' : ''}${changed ? ' changed' : ''}`, 'data-testid': `${ids}${id}`, 'data-changed': changed ? 'true' : null }, v));
  const differs = (a, x) => !!before && JSON.stringify(a ?? null) !== JSON.stringify(x ?? null);
  if (!c) {
    row(t('org.k.companion'), t('org.companionNone'), 'companion', { changed: true });
    return rows;
  }
  row(t('org.k.companion'), `${c.name} · ${new URL(c.url).host}`, 'companion', { changed: differs([c.name, c.url], b && [b.name, b.url]) });
  row(t('org.f.companion.url'), c.url, 'companion-url', { sub: true, changed: differs(c.url, b?.url) });
  row(t('org.f.companion.apiBase'), c.apiBase, 'companion-api', { sub: true, changed: differs(c.apiBase, b?.apiBase) });
  row(t('org.f.companion.auth'), c.auth ? t('org.companionAuth', { tenant: c.auth.tenant, client: c.auth.clientId }) : '—', 'companion-auth', { sub: true, changed: differs(c.auth, b?.auth) });
  const on = Object.entries(c.features).filter(([, v]) => v).map(([k]) => t(`org.feature.${k}`));
  row(t('org.f.companion.features'), on.length ? on.join(', ') : t('org.companionNoFeature'), 'companion-features', { sub: true, changed: differs(c.features, b?.features) });
  row(t('org.f.companion.scope'), scopeBox(c, ids), 'companion-scope', { sub: true, changed: differs(c.scope, b?.scope) });
  rows.push(h('div', { class: 'k sub' }), h('div', { class: 'v sub muted', 'data-testid': `${ids}companion-note` }, t('org.companionNote')));
  return rows;
}

// The companion's scope, counted; opened, its codes.
function scopeBox(c, ids) {
  const counts = [tn('org.scopeCompanies', c.scope.companies.length), tn('org.scopeSuppliers', c.scope.suppliers.length)].join(' · ');
  if (!c.scope.companies.length && !c.scope.suppliers.length) return h('span', null, counts, ' ', h('span', { class: 'muted' }, t('org.scopeEmpty')));
  return h('details', { class: 'org-lists', 'data-testid': `${ids}companion-scope-more` }, h('summary', null, counts),
    h('div', { class: 'org-lists-body' },
      h('div', null, h('b', null, t('org.scopeCompaniesLabel')), ' ', c.scope.companies.join(', ') || '—'),
      h('div', null, h('b', null, t('org.scopeSuppliersLabel')), ' ', c.scope.suppliers.join(', ') || '—')));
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
