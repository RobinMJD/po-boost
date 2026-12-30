// The owner's page (1.96, from Settings & help → Organization): makes the settings file users' links point to. The settings
// to publish, who to contact, a new link for the users to follow, clear or encrypted and signed, with key pairs made here
// and saved as files; the file is read back as PO Boost will read it before it is saved (lib/org-publish.js). Nothing is
// sent, and no key is kept in this browser.
import { h, icon } from '../ui/dom.js';
import { busyClick, copyText, toast } from '../ui/components.js';
import { downloadBlob } from '../ui/exports.js';
import { t } from '../lib/i18n.js';
import { INSECURE } from '../org.js';
import { exportOrgSettings } from '../lib/org-config.js';
import { createKeys, readOwnerKey, readUserKey, MAX_SEALED_BYTES } from '../lib/org-envelope.js';
import { openToEdit, prepareSettings } from '../lib/org-publish.js';
import { readContact, contactFrom, contactDoes, contactLink, contactText, typedContact, CONTACT_ICONS } from '../lib/org-contact.js';
import { problemText, appVersion } from '../ui/org-links.js';

const FILE_NAME = 'po-boost-settings.json';

export function renderPublish(ctx, root) {
  const org = ctx.config.org && !ctx.config.org.demo ? ctx.config.org : null;
  // The settings to publish: { raw, from } ; an encrypted file waiting for its key: { name, text }.
  let start = null;
  let locked = null;
  let form = { revision: '', link: '' };
  // The contact as typed, each kind with its own text: going from one to another loses nothing.
  let contact = { kind: 'mail', mail: '', teams: '', page: '' };
  let mode = 'sealed';
  let owners = []; // readOwnerKey's, the users' present key first
  let next = ''; // the id of the pair whose key the users are to hold next
  let problems = { at: '', list: [] };
  let made = null;
  let moving = false;

  const page = h('div', { class: 'publish', 'data-testid': 'publish' });
  root.append(page);

  const say = (at, list) => { problems = { at, list }; made = null; draw(); };
  const changed = () => { made = null; page.querySelector('[data-testid="publish-ready"]')?.remove(); };

  function begin(raw, from) {
    start = { raw, from };
    locked = null;
    // The next revision: PO Boost never puts an older one in use on its own.
    form = { revision: String(Number.isInteger(raw.revision) ? raw.revision + 1 : 1), link: raw.updates?.link || '' };
    const { kind, text } = typedContact(raw.contact);
    contact = { kind, mail: '', teams: '', page: '', [kind]: text };
    moving = !!form.link;
    problems = { at: '', list: [] };
    made = null;
    draw();
  }

  async function readFile(file, at) {
    if (file.size > MAX_SEALED_BYTES) return void say(at, [{ key: 'org.err.tooLarge' }]);
    try {
      return await file.text();
    } catch {
      return void say(at, [{ key: 'org.err.read' }]);
    }
  }

  async function openFile(file) {
    const text = await readFile(file, 'start');
    if (text === undefined) return undefined;
    const got = await openToEdit(text, { keys: owners.map((o) => o.user) });
    if (got.need === 'key') {
      locked = { name: file.name, text };
      problems = { at: '', list: [] };
      return draw();
    }
    return got.problems ? say('start', got.problems) : begin(got.raw, file.name);
  }

  async function unlock(value) {
    const typed = await readUserKey(value);
    if (typed.problem) return say('start', [typed.problem]);
    const got = await openToEdit(locked.text, { keys: [typed.key.text] });
    return got.problems ? say('start', got.problems) : begin(got.raw, locked.name);
  }

  function addOwner(key) {
    if (owners.some((o) => o.id === key.id)) return;
    owners = [...owners, key];
    // A second pair is the one users move to.
    if (owners.length > 1 && !next) next = key.id;
    problems = { at: '', list: [] };
    made = null;
    draw();
  }

  async function newKeys() {
    const { owner, id } = await createKeys();
    const { key } = await readOwnerKey(owner);
    await downloadBlob(`po-boost-owner-key-${id}.json`, new Blob([owner], { type: 'application/json' }));
    toast(t('pub.keys.saved'), 'ok', 8000);
    addOwner(key);
  }

  async function openKeys(file) {
    const text = await readFile(file, 'keys');
    if (text === undefined) return;
    const { key, problem } = await readOwnerKey(text);
    if (problem) say('keys', [problem]);
    else addOwner(key);
  }

  async function prepare() {
    if (!start) return say('make', [{ key: 'pub.err.start' }]);
    if (mode === 'sealed' && !owners.length) return say('make', [{ key: 'pub.err.keys' }]);
    if (form.revision && !/^\d{1,9}$/.test(form.revision.trim())) return say('make', [{ key: 'org.err.revision' }]);
    const reach = contactFrom(contact.kind, contact[contact.kind]);
    if (reach.problem) return say('make', [reach.problem]);
    const sealed = mode === 'sealed';
    const got = await prepareSettings(start.raw, {
      contact: reach.value, revision: form.revision.trim() ? Number(form.revision) : '', link: moving ? form.link.trim() : '',
      owners: sealed ? owners : [], next: sealed ? owners.find((o) => o.id === next) || null : null, insecure: INSECURE,
    });
    if (got.problems) return say('make', got.problems);
    problems = { at: '', list: [] };
    made = got;
    draw();
    page.querySelector('[data-testid="publish-save"]')?.focus();
    return undefined;
  }

  // ---- drawn
  const problemsAt = (at) => (problems.at === at && problems.list.length ? h('div', { class: 'banner bad', role: 'alert', 'data-testid': 'publish-problems' }, icon('alert'), h('ul', { class: 'grow' }, ...problems.list.map((p) => h('li', null, problemText(p))))) : null);
  const filePick = (testId, label, onFile, cls = 'btn') => {
    const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': `${testId}-input`, onchange: () => { const f = input.files?.[0]; input.value = ''; if (f) onFile(f); } });
    return h('span', null, input, h('button', { type: 'button', class: cls, 'data-testid': testId, onclick: () => input.click() }, icon('upload', { size: 16 }), label));
  };
  const card = (n, id, title, text, ...body) => h('section', { class: 'card publish-card', 'data-testid': `publish-${id}`, 'aria-labelledby': `publish-${id}-title` },
    h('h3', { id: `publish-${id}-title` }, h('span', { class: 'setup-step-n', 'aria-hidden': 'true' }, String(n)), title), h('p', null, text), ...body.filter(Boolean));
  const field = (id, label, help, { value, set, ...attrs }) => h('div', { class: 'field' }, h('label', { for: `publish-f-${id}` }, label),
    h('input', { class: 'input', id: `publish-f-${id}`, value, spellcheck: 'false', autocomplete: 'off', 'data-testid': `publish-f-${id}`, 'aria-describedby': `publish-f-${id}-help`, oninput: (e) => { set(e.target.value); changed(); }, ...attrs }),
    h('div', { class: 'help', id: `publish-f-${id}-help` }, help));

  function startCard() {
    const keyInput = locked ? h('textarea', { class: 'input setup-key-input', id: 'publish-unlock', rows: 3, spellcheck: 'false', autocomplete: 'off', 'data-testid': 'publish-unlock' }) : null;
    return card(1, 'start', t('pub.start.title'), t('pub.start.text'),
      h('div', { class: 'bk-actions' },
        org ? h('button', { type: 'button', class: 'btn', 'data-testid': 'publish-current', onclick: () => begin(exportOrgSettings(org), '') }, icon('building', { size: 16 }), t('pub.start.current')) : null,
        filePick('publish-file', t('pub.start.file'), openFile)),
      locked ? h('div', { class: 'field' }, h('label', { for: 'publish-unlock' }, t('pub.start.key', { name: locked.name })), keyInput,
        h('div', { class: 'bk-actions' }, h('button', { type: 'button', class: 'btn primary', 'data-testid': 'publish-unlock-go', onclick: busyClick(() => unlock(keyInput.value)) }, t('pub.start.open')))) : null,
      problemsAt('start'),
      start ? h('div', { class: 'banner ok', 'data-testid': 'publish-chosen' }, icon('checkCircle'),
        h('span', { class: 'grow' }, h('b', null, start.raw.name || t('cfg.noName')), start.raw.revision != null ? `, ${t('cfg.revision', { n: start.raw.revision })}` : '', ` (${start.from || t('pub.start.inUse')})`)) : null);
  }

  // Who the users' contact button reaches: an e-mail address, a Teams chat or a page, what the button will do, and a try.
  function contactField() {
    const { kind } = contact;
    const does = h('p', { class: 'help publish-contact-does', 'data-testid': 'publish-contact-does', 'aria-live': 'polite' });
    const show = () => {
      const { value, problem } = contactFrom(kind, contact[kind]);
      const known = value ? readContact(value) : null;
      does.hidden = !!problem;
      does.replaceChildren(...(problem ? [] : [h('span', null, contactDoes(value)), known ? h('a', {
        class: 'btn sm', 'data-testid': 'publish-contact-try',
        href: contactLink(value, contactText({ need: 'link', version: appVersion(), revision: form.revision.trim() })),
        ...(known.kind === 'mail' ? {} : { target: '_blank', rel: 'noopener noreferrer' }),
      }, icon(CONTACT_ICONS[known.kind], { size: 14 }), t('pub.contact.try')) : null].filter(Boolean)));
    };
    const choose = (id) => {
      // A person's address does for both.
      if (id !== 'page' && !contact[id] && readContact(contact[kind])?.kind === 'mail') contact[id] = contact[kind];
      contact.kind = id;
      made = null;
      draw();
      page.querySelector(`[data-testid="publish-contact-${id}"]`)?.focus();
    };
    const el = h('div', { class: 'publish-contact', role: 'group', 'aria-labelledby': 'publish-contact-title', 'data-testid': 'publish-contact' },
      h('div', { class: 'publish-contact-head' }, h('b', { id: 'publish-contact-title' }, t('pub.f.contact')),
        h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'publish-contact-title' }, ...['mail', 'teams', 'page'].map((id) => h('button', {
          type: 'button', 'aria-pressed': String(kind === id), 'data-testid': `publish-contact-${id}`, onclick: () => choose(id),
        }, icon(CONTACT_ICONS[id], { size: 14 }), t(`pub.contact.kind.${id}`))))),
      field('contact', t(`pub.contact.label.${kind}`), t(`pub.contact.help.${kind}`), { value: contact[kind], set: (v) => { contact[kind] = v; show(); }, placeholder: kind === 'page' ? 'https://' : 'settings@example.com' }),
      does);
    show();
    return el;
  }

  function detailsCard() {
    return card(2, 'details', t('pub.details.title'), t('pub.details.text'),
      h('div', { class: 'publish-grid' },
        field('revision', t('pub.f.revision'), t('pub.f.revisionHelp'), { value: form.revision, set: (v) => { form.revision = v; }, inputmode: 'numeric' }),
        contactField()),
      h('details', { class: 'setup-vdoc', open: moving || null, 'data-testid': 'publish-move', ontoggle: (e) => { if (e.target.open !== moving) { moving = e.target.open; changed(); } } }, h('summary', { 'data-testid': 'publish-move-toggle' }, t('pub.f.moving')),
        field('link', t('pub.f.link'), t('pub.f.linkHelp'), { type: 'url', value: form.link, set: (v) => { form.link = v; }, placeholder: 'https://' })));
  }

  function keyRow(o, i) {
    const isNext = o.id === next;
    return h('li', { class: 'publish-key', 'data-testid': 'publish-key', 'data-id': o.id, 'data-next': String(isNext) },
      h('div', { class: 'publish-key-head' }, icon('lock', { size: 16 }), h('b', null, t(isNext ? 'pub.keys.next' : 'pub.keys.now')), h('span', { class: 'muted' }, t('pub.keys.pair', { id: o.id })),
        h('span', { class: 'grow' }),
        owners.length > 1 ? h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'publish-key-remove', onclick: () => { owners = owners.filter((x) => x !== o); if (isNext || owners.length < 2) next = ''; changed(); draw(); } }, icon('x', { size: 14 }), t('pub.keys.remove')) : null),
      h('label', { class: 'help', for: `publish-user-key-${i}` }, t('pub.keys.user')),
      h('div', { class: 'publish-user-key' }, h('textarea', { class: 'input setup-key-input', id: `publish-user-key-${i}`, rows: 3, readonly: true, 'data-testid': 'publish-user-key' }, o.user.replace(/(.{5})(?=.)/g, '$1 ')),
        h('button', { type: 'button', class: 'btn', 'data-testid': 'publish-key-copy', onclick: () => copyText(o.user, t('pub.keys.copied')) }, icon('copy', { size: 16 }), t('pub.keys.copy'))));
  }

  function protectCard() {
    const pick = (id, iconName) => h('label', { class: `setup-action${mode === id ? ' selected' : ''}`, 'data-testid': `publish-mode-${id}` },
      h('input', { type: 'radio', name: 'publish-mode', value: id, checked: mode === id || null, onchange: () => { mode = id; made = null; draw(); page.querySelector(`input[name="publish-mode"][value="${id}"]`)?.focus(); } }),
      h('span', null, h('b', null, icon(iconName, { size: 14 }), ' ', t(`pub.mode.${id}`)), h('span', { class: 'muted' }, t(`pub.mode.${id}.text`))));
    return card(3, 'protect', t('pub.protect.title'), t('pub.protect.text'),
      h('div', { class: 'setup-actions', role: 'radiogroup', 'aria-labelledby': 'publish-protect-title' }, pick('sealed', 'lock'), pick('clear', 'eye')),
      ...(mode === 'sealed' ? [
        owners.length ? h('ul', { class: 'publish-keys' }, ...owners.map(keyRow)) : null,
        owners.length < 2 ? h('div', { class: 'publish-add' }, h('p', { class: 'help' }, t(owners.length ? 'pub.keys.addNext' : 'pub.keys.none')),
          h('div', { class: 'bk-actions' },
            h('button', { type: 'button', class: `btn${owners.length ? '' : ' primary'}`, 'data-testid': 'publish-keys-new', onclick: busyClick(newKeys) }, icon('plus', { size: 16 }), t(owners.length ? 'pub.keys.newNext' : 'pub.keys.new')),
            filePick('publish-keys-open', t(owners.length ? 'pub.keys.openNext' : 'pub.keys.open'), openKeys))) : h('p', { class: 'help' }, t('pub.keys.later')),
        problemsAt('keys'),
      ] : []));
  }

  function makeCard() {
    return card(4, 'make', t('pub.make.title'), t('pub.make.text'),
      problemsAt('make'),
      h('div', { class: 'bk-actions' }, h('button', { type: 'button', class: `btn${made ? '' : ' primary'}`, 'data-testid': 'publish-check', onclick: busyClick(prepare) }, icon('shield', { size: 16 }), t('pub.make.check'))),
      made ? h('div', { class: 'publish-ready', 'data-testid': 'publish-ready', role: 'status' },
        h('div', { class: 'banner ok' }, icon('checkCircle'), h('span', { class: 'grow' }, t(made.read.signed ? 'pub.ready.sealed' : 'pub.ready.clear', { name: made.read.raw.name || t('cfg.noName'), n: made.read.raw.revision ?? '—' }))),
        h('div', { class: 'bk-actions' }, h('button', { type: 'button', class: 'btn primary', 'data-testid': 'publish-save', onclick: busyClick(() => downloadBlob(FILE_NAME, new Blob([made.text], { type: 'application/json' }))) }, icon('download', { size: 16 }), t('pub.make.save'))),
        h('ol', { class: 'publish-next' }, ...['put', made.read.signed ? 'give' : 'giveClear', made.read.updates?.nextKey ? 'nextKey' : null, made.read.updates?.link ? 'move' : null].filter(Boolean).map((k) => h('li', null, t(`pub.then.${k}`))))) : null);
  }

  function draw() {
    page.replaceChildren(
      h('div', { class: 'page-head' }, h('div', null, h('a', { class: 'btn ghost sm', href: '#settings', 'data-testid': 'publish-back' }, icon('arrowLeft', { size: 14 }), t('nav.settings')), h('h1', null, t('nav.publish')), h('p', null, t('pub.lead')))),
      startCard(), detailsCard(), protectCard(), makeCard(),
      h('p', { class: 'wl-foot' }, icon('shield', { size: 14 }), h('span', null, t('pub.foot'))));
  }

  if (org) begin(exportOrgSettings(org), '');
  else draw();
  return null;
}
