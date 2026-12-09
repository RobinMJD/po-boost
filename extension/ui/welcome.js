import { h, icon, logo } from './dom.js';
import { openModal, toast } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { FEATURES, ESSENTIALS, DEFAULT_VIEW } from '../lib/features.js';
import { ROLES, roleOf } from '../lib/roles.js';

// The first start (and the first after the update that brought views): the simplified or the advanced view, asked once,
// in the language chosen here. Nothing closes it but a choice, which Settings & help changes later. Another tab's choice
// closes it too (app.js). Returns the dialog. The user's role too (1.66, lib/roles.js: what Home shows first), saved with
// the view once one is picked (else none is chosen: the default).
export function openWelcome(ctx) {
  let busy = false;
  let role = roleOf(ctx.settings);
  let picked = false;
  const m = openModal({ title: t('wl.title'), size: 'lg welcome', dismissible: false, testId: 'welcome' });
  const own = () => [...m.el.querySelectorAll('.wl button')];

  function draw() {
    m.setTitle(t('wl.title'));
    const lang = getLanguage();
    const langBtn = (code, label) => h('button', {
      type: 'button', 'aria-pressed': String(lang === code), lang: code, 'data-testid': `welcome-lang-${code}`, onclick: () => setLanguage(code),
    }, label);
    const list = (items) => h('ul', { class: 'wl-list' }, ...items.map((text) => h('li', null, icon('check', { size: 14 }), h('span', null, text))));
    const choice = (view, iconName, ...body) => h('section', { class: `wl-choice${view === DEFAULT_VIEW ? ' main' : ''}`, 'data-view': view, 'aria-labelledby': `wl-${view}` },
      h('div', { class: 'wl-choice-head' }, h('span', { class: 'wl-icon' }, icon(iconName, { size: 20 })), h('h3', { id: `wl-${view}` }, t(`vw.${view}`))),
      h('p', { class: 'wl-sum' }, t(`wl.${view}Text`)),
      ...body,
      h('button', {
        type: 'button', class: `btn${view === DEFAULT_VIEW ? ' primary' : ''}`, 'data-testid': `welcome-${view}`, autofocus: view === DEFAULT_VIEW,
        onclick: () => choose(view),
      }, t(`wl.use.${view}`)));
    m.setContent(h('div', { class: 'wl' },
      h('div', { class: 'wl-top' }, logo(44),
        h('div', { class: 'grow' }, h('p', { class: 'wl-lead' }, t('wl.lead')), h('p', { class: 'wl-text' }, t('wl.text'))),
        h('div', { class: 'seg', role: 'group', 'aria-label': t('st.language') }, langBtn('en', 'English'), langBtn('fr', 'Français'))),
      h('div', { class: 'wl-role' }, h('span', { class: 'wl-role-label', id: 'wl-role' }, t('role.label')),
        h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'wl-role' }, ...ROLES.map((id) => h('button', {
          type: 'button', 'aria-pressed': String(role === id), 'data-testid': `welcome-role-${id}`, onclick: () => setRole(id),
        }, t(`role.${id}`)))),
        h('span', { class: 'wl-role-help' }, t('wl.roleHelp'))),
      h('div', { class: 'wl-choices' },
        choice('simple', 'zap', list(ESSENTIALS.map((id) => t(`vw.has.${id}`)))),
        choice('advanced', 'grid', h('p', { class: 'wl-plus' }, t('wl.plus')), list(FEATURES.map((f) => t(`ft.${f.id}`))))),
      h('p', { class: 'wl-foot' }, icon('sliders', { size: 14 }), h('span', null, t('wl.later')))));
  }

  // PO Boost in that language at once (saved with the settings), this dialog included.
  async function setLanguage(code) {
    if (busy || code === getLanguage()) return;
    await ctx.changeLanguage(code);
    draw();
    m.el.querySelector(`[data-testid="welcome-lang-${code}"]`)?.focus();
  }

  function setRole(id) {
    if (busy || role === id) return;
    role = id;
    picked = true;
    draw();
    m.el.querySelector(`[data-testid="welcome-role-${id}"]`)?.focus();
  }

  async function choose(view) {
    if (busy) return;
    busy = true;
    for (const b of own()) b.disabled = true;
    try {
      await ctx.saveSettings({ view, ...(picked ? { role } : {}) });
    } catch (err) {
      busy = false;
      for (const b of own()) b.disabled = false;
      toast(errorText(err), 'bad', 7000);
      return;
    }
    m.close();
    toast(t(`vw.saved.${view}`), 'ok', 7000);
  }

  draw();
  return m;
}
