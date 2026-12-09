// A person picked from a list (1.66, the owner of POs: ui/owner.js): a search box over a list of people, filtered as one
// types (first name, last name or login; accents and case aside). It is a combobox over a listbox: the focus stays in the
// search box; arrows move through the people shown, Enter picks one, Escape clears the search (then closes the dialog);
// a click picks one too. Each person: { login, name ("First LAST", '' when not known), hint (their role: "you", "current
// owner", "requester of 3 POs") }; shown in the order given.
import { h } from './dom.js';
import { t } from '../lib/i18n.js';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const loginOf = (v) => String(v ?? '').trim().toLowerCase();
// Whether `person` is found by `query`: each of its words in their name or login.
export function matchesPerson(person, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fold(`${person.name || ''} ${person.login}`);
  return words.every((w) => text.includes(w));
}

let seq = 0;

// `label`: what the list is (screen readers); `testId`: the prefix of its parts' test ids; `onPick(person)`: a person
// picked. Returns { el, input, setPeople(list), select(login), clear(), picked(), focus() }.
export function personPicker({ label, placeholder = '', people = [], selected = '', testId = 'person', onPick = () => {} }) {
  const id = `pk-${++seq}`;
  let all = people;
  let shown = [];
  let active = -1;
  let picked = loginOf(selected);
  const input = h('input', {
    type: 'search', class: 'input pk-search', id: `${id}-q`, role: 'combobox', 'aria-expanded': 'true', 'aria-controls': `${id}-list`,
    'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false', placeholder, 'data-testid': `${testId}-search`,
  });
  const list = h('ul', { class: 'pk-list', id: `${id}-list`, role: 'listbox', 'aria-label': label, tabindex: '-1', 'data-testid': `${testId}-list` });
  const empty = h('p', { class: 'pk-empty muted', hidden: true, 'data-testid': `${testId}-none` }, t('pk.none'));
  const el = h('div', { class: 'pk' }, input, list, empty);

  const optionId = (i) => `${id}-o${i}`;
  function setActive(i, { scroll = true } = {}) {
    active = shown.length && i >= 0 ? Math.min(shown.length - 1, i) : -1;
    list.querySelectorAll('[role="option"]').forEach((li, j) => li.classList.toggle('active', j === active));
    if (active >= 0) input.setAttribute('aria-activedescendant', optionId(active));
    else input.removeAttribute('aria-activedescendant');
    if (scroll && active >= 0) list.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }

  function draw() {
    shown = all.filter((p) => matchesPerson(p, input.value));
    list.replaceChildren(...shown.map((p, i) => {
      const on = loginOf(p.login) === picked;
      return h('li', {
        role: 'option', id: optionId(i), class: `pk-option${on ? ' on' : ''}`, 'aria-selected': String(on), 'data-login': loginOf(p.login), 'data-testid': `${testId}-option`,
        // The focus stays in the search box.
        onmousedown: (e) => e.preventDefault(),
        onclick: () => pick(p),
      }, h('span', { class: 'pk-who' }, h('span', { class: 'pk-name' }, p.name || p.login), p.name ? h('span', { class: 'pk-login' }, p.login) : null),
      p.hint ? h('span', { class: 'pk-hint' }, p.hint) : null);
    }));
    empty.hidden = shown.length > 0;
    list.hidden = !shown.length;
    // The one picked, else the first, ready for Enter.
    const at = shown.findIndex((p) => loginOf(p.login) === picked);
    setActive(input.value.trim() ? Math.max(0, at) : at, { scroll: true });
  }

  function pick(p) {
    picked = loginOf(p.login);
    draw();
    onPick(p);
  }

  input.addEventListener('input', () => {
    // Escape clears a search first (the dialog closes on the next one).
    if (input.value) el.dataset.escape = 'own';
    else delete el.dataset.escape;
    draw();
    if (input.value.trim()) setActive(0);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active < 0 ? 0 : Math.max(0, active + (e.key === 'ArrowDown' ? 1 : -1)));
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault();
      setActive(shown.length - 1);
    } else if (e.key === 'Enter') {
      if (active < 0 || !shown[active]) return;
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = '';
      delete el.dataset.escape;
      draw();
    }
  });

  draw();
  return {
    el,
    input,
    setPeople(next) {
      all = next;
      draw();
    },
    // Shown picked, without telling onPick (a code typed that is someone of the list).
    select(login) {
      picked = loginOf(login);
      draw();
    },
    clear() {
      picked = '';
      draw();
    },
    picked: () => all.find((p) => loginOf(p.login) === picked) || null,
    focus: () => input.focus(),
  };
}
