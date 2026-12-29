// Favorites, tags and "Managed by me" on screen (lib/marks.js): a PO's star, its tag chips, the tag editor of PO details,
// the managed switch (row menus, PO details), the filters of the lists and the tags card of Settings. Every change is one
// write to this browser's storage, made from what it holds at that moment (another PO Boost tab may have changed it); the
// lists follow through store.onChange.
import { h, icon, keepFocus } from './dom.js';
import { textList } from './list-field.js';
import { busyClick, toast, promptDialog, confirmDialog, attachMenu } from './components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import {
  marksOf, emptyMarks, isFavorite, tagsOfOrder, setFavorite, addTag, removeTag, createTag, renameTag, recolorTag, deleteTag, tagInUse,
  markCounts, tagProblem, cleanTagName, TAG_COLORS, MARK_LIMITS, markOf, markKey, isManaged, setManaged,
} from '../lib/marks.js';

export const readMarks = async () => marksOf(await store.get(store.KEYS.marks, null));
// One change to the marks, from what is stored now; resolves to the marks written.
// Changes the favorites and tags as stored now (another tab may have changed them); resolves to what was written.
export const writeMarks = (change) => write(change);

async function write(change) {
  let written = null;
  await store.update(store.KEYS.marks, (value) => {
    written = change(marksOf(value));
    return written;
  }, emptyMarks());
  return written;
}

// ---------------------------------------------------------------- star and chips

// Stars being saved, by PO: a star drawn meanwhile (its list or PO details drawn again) waits for that save too.
const starWrites = new Map();

// The star of a PO: on or off in one click. Until that is saved no click counts, on any star of the PO, and the second
// click of a double click never counts (it would undo the first). `labelled`: with its name (PO details).
// `sync(marks)` shows the marks as they are now, without drawing the star again.
export function favoriteButton(order, marks, { labelled = false, testId = 'po-favorite' } = {}) {
  const key = markKey(order);
  let on = isFavorite(marks, order);
  const btn = h('button', { type: 'button', class: labelled ? 'btn sm fav-btn' : 'fav-btn', 'data-testid': testId });
  // Not `disabled` while saving: a disabled button loses the keyboard's focus. Clicks are ignored all the same.
  function wait(job) {
    btn.classList.add('busy');
    btn.setAttribute('aria-disabled', 'true');
    btn.setAttribute('aria-busy', 'true');
    job.then((written) => { on = isFavorite(written, order); }, () => {}).then(() => {
      btn.classList.remove('busy');
      btn.removeAttribute('aria-disabled');
      btn.removeAttribute('aria-busy');
      paint();
    });
  }
  btn.addEventListener('click', (e) => {
    if (e.detail > 1 || starWrites.has(key)) return;
    const next = !on;
    const job = write((m) => setFavorite(m, order, next)).finally(() => starWrites.delete(key));
    starWrites.set(key, job);
    wait(job);
    job.then((written) => { if (isFavorite(written, order) !== next) toast(problemText('posFull'), 'bad', 6000); },
      (err) => toast(errorText(err), 'bad', 6000));
  });
  btn.sync = (now) => {
    if (starWrites.has(key)) return;
    on = isFavorite(now, order);
    paint();
  };
  function paint() {
    const name = t(on ? 'mk.unfavorite' : 'mk.favorite');
    const po = order.number;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', po ? t(on ? 'mk.unfavoriteOf' : 'mk.favoriteOf', { po }) : name);
    btn.title = name;
    btn.replaceChildren(...[icon(on ? 'starFilled' : 'star', { size: labelled ? 15 : 16 }), labelled ? h('span', null, t('mk.favorite.label')) : null].filter(Boolean));
  }
  paint();
  if (starWrites.has(key)) wait(starWrites.get(key));
  return btn;
}

// The star of a PO switched from a row's menu: as one click on its star (one save at a time per PO), then said.
export async function toggleFavorite(order) {
  const key = markKey(order);
  if (starWrites.has(key)) return;
  const next = !isFavorite(await readMarks(), order);
  const job = write((m) => setFavorite(m, order, next)).finally(() => starWrites.delete(key));
  starWrites.set(key, job);
  try {
    const written = await job;
    if (isFavorite(written, order) !== next) toast(problemText('posFull'), 'bad', 6000);
    else toast(t(next ? 'mk.favorited' : 'mk.unfavorited', { po: order.number }));
  } catch (err) {
    toast(errorText(err), 'bad', 6000);
  }
}

// ---------------------------------------------------------------- managed by the user (1.43)

// Managed switches being saved, by PO: one at a time per PO, whatever button or menu asked.
const managedWrites = new Map();

// The PO managed by the user, or no longer, then said (what it changes, and a way back). Resolves to whether it is
// managed now (null: not saved).
export async function setManagedOf(order, next, { quiet = false } = {}) {
  const key = markKey(order);
  if (managedWrites.has(key) || (next && order?.mine)) return null;
  const job = write((m) => setManaged(m, order, next)).finally(() => managedWrites.delete(key));
  managedWrites.set(key, job);
  try {
    const written = await job;
    const now = isManaged(written, order);
    if (now !== next) toast(t('mg.full'), 'bad', 8000);
    else if (!quiet) {
      toast(t(next ? 'mg.marked' : 'mg.unmarked', { po: order.number }), 'ok', 9000,
        { action: { label: t('bk.undo'), testId: 'managed-undo', run: () => setManagedOf(order, !next, { quiet: true }) } });
    }
    return now;
  } catch (err) {
    toast(errorText(err), 'bad', 6000);
    return null;
  }
}

// The "Managed by me" mark of a colleague's PO in a list or on its page.
export const managedChip = () => h('span', { class: 'managed-tag', 'data-testid': 'managed-tag', title: t('mg.chipTip') },
  icon('userCheck', { size: 12 }), t('mg.chip'));

// PO details: "Managed by me", on or off, for a colleague's PO. Follows changes made elsewhere; `dispose()` stops that.
export function managedSwitch(order) {
  let on = false;
  let disposed = false;
  const btn = h('button', { type: 'button', class: 'btn sm managed-btn', 'data-testid': 'po-managed', 'aria-pressed': 'false' });
  function paint() {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = t(on ? 'mg.unmarkTip' : 'mg.markTip');
    btn.replaceChildren(icon(on ? 'userCheck' : 'userPlus', { size: 14 }), h('span', null, t('mg.chip')));
  }
  // Not `disabled` while saving (the focus would be lost); clicks meanwhile, and a double click's second, do nothing.
  btn.addEventListener('click', async (e) => {
    if (e.detail > 1 || btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    btn.setAttribute('aria-disabled', 'true');
    try {
      const now = await setManagedOf(order, !on);
      if (now != null) on = now;
    } finally {
      btn.removeAttribute('aria-busy');
      btn.removeAttribute('aria-disabled');
      paint();
    }
  });
  const unsubscribe = store.onChange((changes) => {
    if (disposed || !changes[store.KEYS.marks] || managedWrites.has(markKey(order))) return;
    on = isManaged(marksOf(changes[store.KEYS.marks].newValue), order);
    paint();
  });
  paint();
  readMarks().then((m) => { if (!disposed) { on = isManaged(m, order); paint(); } }, () => {});
  return { el: btn, dispose() { disposed = true; unsubscribe?.(); } };
}

export const tagChip = (tag, ...extra) => h('span', { class: 'tag-chip', 'data-color': tag.color, 'data-testid': 'po-tag' }, h('span', { class: 'nm' }, tag.name), ...extra);

export function tagChips(marks, order) {
  const tags = tagsOfOrder(marks, order);
  return tags.length ? h('div', { class: 'tag-row' }, ...tags.map((tg) => tagChip(tg))) : null;
}

// ---------------------------------------------------------------- PO details

const problemText = (problem) => t(`mk.err.${problem}`);

// PO details: the PO's star, its tags (each removable) and a way to add one, existing or new by its name. Follows
// changes made in other PO Boost tabs; `dispose()` stops that.
// `compact` (1.83, the top bar of a PO's page): the star alone, the tags on one line, "+" to add one; the tags that do
// not fit fold into "+N", which shows them all. `fit()` folds them again for the room there is now (the page calls it
// as that room changes).
export function markEditor(order, { compact = false } = {}) {
  const el = h('div', { class: compact ? 'mk-tags compact' : 'mk-tags', 'data-testid': 'po-tags', 'aria-busy': 'true' });
  let chips = [];
  let more = null;
  let unfolded = false;
  // The star stays the same button (a save under way, and the focus, stay on it); the rest is drawn again.
  let star = null;
  const rest = h('span', { class: 'mk-rest' });
  let marks = emptyMarks();
  let adding = false;
  let busy = false;
  let disposed = false;

  function render(focus = null) {
    if (disposed) return;
    el.removeAttribute('aria-busy');
    if (star) star.sync(marks);
    else {
      star = favoriteButton(order, marks, { labelled: !compact });
      el.append(star, rest);
    }
    const tags = tagsOfOrder(marks, order);
    const full = tags.length >= MARK_LIMITS.tagsPerPo;
    chips = tags.map((tg) => tagChip(tg, h('button', {
        type: 'button', class: 'tag-x', 'aria-label': t('mk.removeTag', { name: tg.name }), title: t('mk.removeTag', { name: tg.name }), 'data-testid': 'po-tag-remove',
        onclick: busyClick(async (e) => {
          // The second click of a double click would land on the next tag's ×, drawn where this one was.
          if (e.detail > 1 || busy) return;
          busy = true;
          try {
            marks = await write((m) => removeTag(m, order, tg.id));
          } finally {
            busy = false;
          }
          render('add');
        }),
      }, icon('x', { size: 11 }))));
    more = compact ? h('button', {
      type: 'button', class: 'btn sm ghost mk-more', 'data-testid': 'po-tags-more', hidden: true, 'aria-expanded': String(unfolded),
      'aria-label': t('mk.lessTags'), title: t('mk.lessTags'),
      onclick: () => { unfolded = !unfolded; fit(); },
    }) : null;
    const addBtn = compact
      ? h('button', {
        type: 'button', class: 'btn sm ghost icon-only mk-add', 'data-testid': 'po-tag-add', disabled: full,
        'aria-label': t('mk.addTag'), title: full ? problemText('poFull') : t('mk.addTag'),
        onclick: () => { adding = true; render('input'); },
      }, icon('plus', { size: 14 }))
      : h('button', {
        type: 'button', class: 'btn sm ghost', 'data-testid': 'po-tag-add', disabled: full,
        title: full ? problemText('poFull') : null,
        onclick: () => { adding = true; render('input'); },
      }, icon('plus', { size: 14 }), t('mk.addTag'));
    rest.replaceChildren(...[compact ? null : h('span', { class: 'mk-tags-label' }, icon('tag', { size: 14 }), t('mk.tags')),
      ...chips, more, adding ? adder() : addBtn].filter(Boolean));
    el.classList.toggle('adding', adding);
    fit();
    if (focus === 'input') el.querySelector('input')?.focus();
    if (focus === 'add') el.querySelector('[data-testid="po-tag-add"]')?.focus();
  }

  // Compact: the tags that do not fit on the line hidden from the last one, "+N" naming them; all of them shown (on as
  // many lines as they need) while a tag is being added or "+N" was clicked.
  function fit() {
    if (!compact || disposed || !more) return;
    for (const c of chips) c.hidden = false;
    more.hidden = true;
    const open = unfolded || adding;
    el.classList.toggle('open', open);
    const over = () => el.scrollWidth > el.clientWidth + 1;
    let hiddenTags = [];
    if (!open && el.isConnected && over()) {
      more.hidden = false;
      for (let i = chips.length - 1; i >= 0 && over(); i -= 1) {
        chips[i].hidden = true;
        hiddenTags = [chips[i], ...hiddenTags];
      }
    }
    if (unfolded && chips.length) {
      more.hidden = false;
      more.textContent = '−';
      more.setAttribute('aria-label', t('mk.lessTags'));
      more.title = t('mk.lessTags');
    } else if (hiddenTags.length) {
      const names = hiddenTags.map((c) => c.textContent.trim()).join(', ');
      more.textContent = `+${hiddenTags.length}`;
      more.setAttribute('aria-label', tn('mk.moreTags', hiddenTags.length, { names }));
      more.title = names;
    }
    more.setAttribute('aria-expanded', String(unfolded));
  }

  // Type a name: an existing tag is taken as it is, a new one is created; Enter adds, Escape cancels.
  function adder() {
    const onPo = new Set(markOf(marks, order)?.tags || []);
    const list = textList({
      testId: 'po-tag-input', label: t('mk.tagPlaceholder'), placeholder: t('mk.tagPlaceholder'), attrs: { maxlength: String(MARK_LIMITS.tagName * 2) },
      options: marks.tags.filter((tg) => !onPo.has(tg.id)).map((tg) => ({ value: tg.name, label: tg.name })),
    });
    const { input } = list;
    const error = h('span', { class: 'mk-error', role: 'alert', 'data-testid': 'po-tag-error', hidden: true });
    const addBtn = h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'po-tag-save', disabled: true, onclick: busyClick(add) }, t('mk.add'));
    const cancelBtn = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-tag-cancel', onclick: () => close() }, t('g.cancel'));
    const existing = (name) => marks.tags.find((tg) => cleanTagName(tg.name).toLocaleLowerCase() === cleanTagName(name).toLocaleLowerCase());
    function check() {
      const name = cleanTagName(input.value);
      // A tag typed and not added yet (ui/update-prompt.js).
      if (name) input.dataset.unsaved = 'tag';
      else delete input.dataset.unsaved;
      const tag = existing(name);
      let problem = null;
      if (!name) problem = 'empty';
      else if (tag && onPo.has(tag.id)) problem = 'already';
      else if (!tag) problem = tagProblem(name, marks.tags) || (marks.tags.length >= MARK_LIMITS.tags ? 'full' : null);
      const shown = problem && problem !== 'empty' ? problem : null;
      error.hidden = !shown;
      error.textContent = shown ? problemText(shown) : '';
      if (!busy) addBtn.disabled = !!problem;
      return problem;
    }
    async function add() {
      if (busy || check()) return;
      busy = true;
      for (const c of [input, addBtn, cancelBtn]) c.disabled = true;
      const name = input.value;
      // Checked again against what is stored now (another tab may have changed it): nothing half done, never a tag
      // created that the PO then lacks.
      let problem = null;
      try {
        marks = await write((m) => {
          const { marks: next, tag } = createTag(m, name);
          if (!tag) problem = tagProblem(name, m.tags) || 'full';
          else if (!markOf(next, order)?.tags.includes(tag.id) && (markOf(next, order)?.tags.length || 0) >= MARK_LIMITS.tagsPerPo) problem = 'poFull';
          else {
            const tagged = addTag(next, order, tag.id);
            if (markOf(tagged, order)?.tags.includes(tag.id)) return tagged;
            problem = 'posFull';
          }
          return m;
        });
      } catch (err) {
        for (const c of [input, cancelBtn]) c.disabled = false;
        busy = false;
        check();
        throw err;
      }
      busy = false;
      if (problem) {
        for (const c of [input, cancelBtn]) c.disabled = false;
        check();
        error.hidden = false;
        error.textContent = problemText(problem);
        input.focus();
        return;
      }
      adding = false;
      render('add');
    }
    function close() {
      if (busy) return;
      adding = false;
      render('add');
    }
    input.addEventListener('input', check);
    const box = h('span', {
      class: 'mk-adder', 'data-escape': 'own',
      onkeydown: (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if (e.key === 'Enter' && e.target === input) {
          e.preventDefault();
          if (!addBtn.disabled) addBtn.click();
        }
      },
    }, list.el, addBtn, cancelBtn, error);
    return box;
  }

  const unsubscribe = store.onChange((changes) => {
    if (disposed || !changes[store.KEYS.marks]) return;
    marks = marksOf(changes[store.KEYS.marks].newValue);
    // A name being typed stays as it is.
    if (!adding && !busy) keepFocus(el, () => render());
  });
  readMarks().then((m) => {
    marks = m;
    render();
  }, () => render());
  return { el, fit, dispose() { disposed = true; unsubscribe?.(); } };
}

// ---------------------------------------------------------------- list filters

const FILTERS_NONE = Object.freeze({ favorites: false, managed: false, tags: [], covered: [] });

// The filters of a list, kept for the browser tab (sessionStorage `key`), without tags deleted since.
export function storedFilters(key, marks) {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) || 'null');
    const ids = new Set(marks.tags.map((tg) => tg.id));
    return {
      favorites: v?.favorites === true, managed: v?.managed === true, tags: Array.isArray(v?.tags) ? v.tags.filter((id) => ids.has(id)) : [],
      covered: Array.isArray(v?.covered) ? v.covered.filter((c) => typeof c === 'string').slice(0, 10) : [],
    };
  } catch {
    return { ...FILTERS_NONE };
  }
}

export function saveFilters(key, filters) {
  try {
    sessionStorage.setItem(key, JSON.stringify(filters));
  } catch { /* kept for this page only */ }
}

export const filtering = (filters) => !!filters && (filters.favorites || filters.managed || filters.tags.length > 0 || filters.covered?.length > 0);

// "Managed by me" (POs the user manages), the colleagues covered for (`whose`: coveredFilter's button, while covering
// for someone), "Favorites" and one button per tag, each with how many POs have it; several tags show POs with any of
// them. `marksOn`: favorites and tags shown (Settings & help); "Managed by me" is there either way, as long as the user
// manages a PO. Nothing to show otherwise.
export function markFilters(marks, filters, onChange, { marksOn = true, whose = null } = {}) {
  const counts = markCounts(marks);
  const showMarks = marksOn && (counts.favorites > 0 || marks.tags.length > 0 || filters.favorites || filters.tags.length > 0);
  const showManaged = counts.managed > 0 || filters.managed;
  if (!showMarks && !showManaged && !whose) return null;
  const chip = (pressed, testId, onclick, ...content) => h('button', {
    type: 'button', class: `mk-filter${pressed ? ' on' : ''}`, 'aria-pressed': String(pressed), 'data-testid': testId, onclick,
  }, ...content);
  const managed = showManaged ? chip(filters.managed, 'filter-managed', () => onChange({ ...filters, managed: !filters.managed }),
    icon('userCheck', { size: 14 }), t('mg.chip'), h('span', { class: 'n' }, String(counts.managed))) : null;
  if (managed) managed.title = t('mg.filterTip');
  return h('div', { class: 'mk-filters', role: 'group', 'aria-label': t('mk.filters'), 'data-testid': 'mark-filters' },
    h('span', { class: 'mk-filters-label' }, t('mk.filters')),
    managed, whose,
    showMarks ? chip(filters.favorites, 'filter-favorites', () => onChange({ ...filters, favorites: !filters.favorites }),
      icon(filters.favorites ? 'starFilled' : 'star', { size: 14 }), t('mk.favorites'), h('span', { class: 'n' }, String(counts.favorites))) : null,
    ...(showMarks ? marks.tags : []).map((tg) => {
      const on = filters.tags.includes(tg.id);
      const n = counts.tags[tg.id] || 0;
      const b = chip(on, 'filter-tag', () => onChange({ ...filters, tags: on ? filters.tags.filter((id) => id !== tg.id) : [...filters.tags, tg.id] }),
        h('span', { class: 'dot', 'data-color': tg.color, 'aria-hidden': 'true' }), tg.name, h('span', { class: 'n' }, String(n)));
      b.dataset.tag = tg.id;
      if (n || tagInUse(marks, tg.id)) return b;
      // A tag no PO holds (1.66), not even one a backup brought: deleted from here at once, nothing to lose; out of the
      // filter too. Checked again as it is written (another tab may have used it since).
      const del = h('button', {
        type: 'button', class: 'mk-filter-del', 'data-testid': 'filter-tag-delete', 'data-tag': tg.id,
        'aria-label': t('mk.deleteTag', { name: tg.name }), title: t('mk.deleteUnused', { name: tg.name }),
        onclick: busyClick(async () => {
          let used = false;
          await write((m) => ((used = tagInUse(m, tg.id)) ? m : deleteTag(m, tg.id)));
          if (used) return;
          if (on) onChange({ ...filters, tags: filters.tags.filter((id) => id !== tg.id) });
          toast(t('mk.deleted', { name: tg.name }));
        }),
      }, icon('x', { size: 12 }));
      return h('span', { class: 'mk-filter-group' }, b, del);
    }),
    filtering(filters) ? h('button', { type: 'button', class: 'link-btn', 'data-testid': 'filter-clear', onclick: () => onChange({ ...FILTERS_NONE }) }, t('mk.clear')) : null);
}

// "Show only" the POs of the colleagues covered for (1.47), there while covering for someone. One colleague: a button
// showing only their POs. Several: a menu with a tick box for each (and one for all of them). With "Managed by me", a PO
// either one keeps shows (lib/cover.js matchesWhose). `onChange(codes)`: the colleagues ticked. Made once per page, so
// that its menu stays open while the list is drawn again: `update(people, codes)` (lib/cover.js coveredPeople) says
// who is covered for and who is ticked; `el` is the button to show (null: no one covered for).
export function coveredFilter(onChange) {
  let people = [];
  let codes = [];
  const parts = () => [icon('users', { size: 14 }), h('span', { class: 'cvf-label' }), h('span', { class: 'n' })];
  const single = h('button', {
    type: 'button', class: 'mk-filter cvf', 'data-testid': 'filter-covered',
    onclick: () => onChange(codes.length ? [] : [people[0].code]),
  }, ...parts());
  const several = h('button', { type: 'button', class: 'mk-filter cvf', 'data-testid': 'filter-covered' }, ...parts(), h('span', { class: 'cvf-chev' }, icon('chevronDown', { size: 12 })));
  const menu = attachMenu(several, () => items());
  menu.wrap.classList.add('cvf-menu');
  const menuEl = menu.wrap.querySelector('.menu');

  const toggle = (next) => {
    codes = people.map((p) => p.code).filter((c) => next.includes(c));
    paintItems();
    onChange(codes);
  };
  // Ticked: every one for "all of them" (some: mixed), else that colleague.
  const stateOf = (code) => (code ? String(codes.includes(code)) : codes.length === people.length ? 'true' : codes.length ? 'mixed' : 'false');
  const item = (testId, title, subtitle, onclick, code = null) => h('button', {
    type: 'button', class: 'menu-item', role: 'menuitemcheckbox', 'aria-checked': stateOf(code), 'data-testid': testId, 'data-code': code, 'data-tag': code, onclick,
  },
    h('span', { class: 'cvf-box', 'aria-hidden': 'true' }, icon('check', { size: 12 }), icon('minus', { size: 12 })),
    h('span', { class: 'grow' }, h('span', { class: 't' }, title), subtitle ? h('span', { class: 's' }, subtitle) : null));
  function items() {
    const all = item('filter-covered-all', t('cv.filterEveryone'), null, () => toggle(codes.length === people.length ? [] : people.map((p) => p.code)));
    const each = people.map((p) => {
      return item('filter-covered-item', p.label, [p.login && p.login !== p.label ? p.login : '', tn('cv.count', p.count)].filter(Boolean).join(' · '), () => toggle(codes.includes(p.code) ? codes.filter((c) => c !== p.code) : [...codes, p.code]), p.code);
    });
    return [h('div', { class: 'menu-note' }, t('cv.filterNote')), all, h('div', { class: 'menu-sep', role: 'separator' }), ...each];
  }
  function paintItems() {
    for (const el of menuEl.querySelectorAll('.menu-item[role="menuitemcheckbox"]')) el.setAttribute('aria-checked', stateOf(el.dataset.code || null));
  }

  function update(nextPeople, nextCodes) {
    const same = nextPeople.map((p) => `${p.code}:${p.count}:${p.label}`).join() === people.map((p) => `${p.code}:${p.count}:${p.label}`).join();
    people = nextPeople;
    codes = people.map((p) => p.code).filter((c) => (nextCodes || []).includes(c));
    const on = codes.length > 0;
    const chosen = people.filter((p) => codes.includes(p.code));
    // Their logins on hover (1.74.1: the chip names them).
    const logins = people.filter((p) => p.login && p.login !== p.label).map((p) => `${p.label}: ${p.login}`);
    const fill = (btn, label, n, tip) => {
      btn.classList.toggle('on', on);
      btn.querySelector('.cvf-label').textContent = label;
      btn.querySelector('.n').textContent = String(n);
      btn.title = logins.length ? `${tip} (${logins.join(', ')})` : tip;
    };
    const sum = (list) => list.reduce((s, p) => s + p.count, 0);
    if (people.length === 1) {
      single.setAttribute('aria-pressed', String(on));
      fill(single, t('cv.filterFor', { names: people[0].label }), people[0].count, t('cv.filterOneTip', { name: people[0].label }));
      menu.close();
    } else if (people.length > 1) {
      fill(several, !on ? t('cv.filterButton') : chosen.length <= 2 ? t('cv.filterFor', { names: chosen.map((p) => p.label).join(', ') }) : tn('cv.filterForMany', chosen.length),
        sum(on ? chosen : people), t('cv.filterTip'));
      if (!menuEl.hidden) {
        if (same) paintItems();
        else keepFocus(menuEl, () => menuEl.replaceChildren(...items()));
      }
    } else menu.close();
  }

  return {
    update,
    get el() { return people.length === 1 ? single : people.length > 1 ? menu.wrap : null; },
  };
}

// ---------------------------------------------------------------- Settings

// The user's tags: how many POs carry each, a colour, a name, and deletion (from every PO, after a confirmation).
export function tagsCard() {
  const el = h('div', { class: 'card', 'data-testid': 'tags-card' });
  let marks = emptyMarks();
  let disposed = false;

  const newBtn = h('button', {
    type: 'button', class: 'btn', 'data-testid': 'tag-new',
    onclick: busyClick(async () => {
      const name = await promptDialog({ title: t('mk.newTag'), label: t('mk.tagName'), value: '', maxLength: MARK_LIMITS.tagName });
      if (!name) return;
      const problem = tagProblem(name, marks.tags) || (marks.tags.length >= MARK_LIMITS.tags ? 'full' : null);
      if (problem) {
        toast(problemText(problem), 'bad', 6000);
        return;
      }
      marks = await write((m) => createTag(m, name).marks);
      render();
    }),
  }, icon('plus', { size: 16 }), t('mk.newTag'));

  function colorButton(tg) {
    const btn = h('button', {
      type: 'button', class: 'mk-swatch', 'data-color': tg.color, 'aria-label': t('mk.colorOf', { name: tg.name }), title: t('mk.colorOf', { name: tg.name }), 'data-testid': 'tag-color',
    });
    const menu = attachMenu(btn, (close) => TAG_COLORS.map((c) => h('button', {
      type: 'button', class: 'menu-item', role: 'menuitem', 'aria-current': c === tg.color ? 'true' : null, 'data-testid': 'tag-color-option', 'data-color': c,
      onclick: async () => {
        close();
        if (c === tg.color) return;
        marks = await write((m) => recolorTag(m, tg.id, c));
        render();
      },
    }, h('span', { class: 'dot', 'data-color': c, 'aria-hidden': 'true' }), h('span', { class: 'grow' }, h('span', { class: 't' }, t(`mk.color.${c}`))),
    c === tg.color ? icon('check', { size: 14 }) : null)));
    menu.wrap.classList.add('mk-color-menu');
    return menu.wrap;
  }

  function render() {
    if (disposed) return;
    const counts = markCounts(marks);
    const row = (tg) => h('li', { 'data-testid': 'tag-row', 'data-tag': tg.id },
      colorButton(tg), h('span', { class: 'nm' }, tg.name), h('span', { class: 'n' }, tn('mk.tagCount', counts.tags[tg.id] || 0)),
      h('button', {
        type: 'button', class: 'btn sm ghost', 'aria-label': t('mk.renameTag', { name: tg.name }), title: t('mk.renameTag', { name: tg.name }), 'data-testid': 'tag-rename',
        onclick: busyClick(async () => {
          const name = await promptDialog({ title: t('mk.renameTag', { name: tg.name }), label: t('mk.tagName'), value: tg.name, maxLength: MARK_LIMITS.tagName });
          if (!name || name === tg.name) return;
          const problem = tagProblem(name, marks.tags, tg.id);
          if (problem) {
            toast(problemText(problem), 'bad', 6000);
            return;
          }
          marks = await write((m) => renameTag(m, tg.id, name));
          render();
        }),
      }, icon('edit', { size: 14 })),
      h('button', {
        type: 'button', class: 'btn sm ghost danger', 'aria-label': t('mk.deleteTag', { name: tg.name }), title: t('mk.deleteTag', { name: tg.name }), 'data-testid': 'tag-delete',
        onclick: busyClick(async () => {
          const n = counts.tags[tg.id] || 0;
          const ok = await confirmDialog({ title: t('mk.deleteTitle', { name: tg.name }), text: n ? tn('mk.deleteText', n) : t('mk.deleteTextNone'), confirmLabel: t('mk.delete'), danger: true });
          if (!ok) return;
          marks = await write((m) => deleteTag(m, tg.id));
          render();
          toast(t('mk.deleted', { name: tg.name }));
        }),
      }, icon('trash', { size: 14 })));
    el.replaceChildren(...[
      h('h3', null, icon('tag'), t('mk.tagsTitle')), h('p', null, t('mk.tagsText')),
      marks.tags.length ? h('ul', { class: 'mk-taglist', 'data-testid': 'tag-list' }, ...marks.tags.map(row))
        : h('p', { class: 'muted', 'data-testid': 'tags-none' }, t('mk.tagsNone')),
      // Imported from files, waiting for their PO to show in Talentia's lists: the user can let them go.
      marks.pending.length ? h('div', { class: 'mk-pending', 'data-testid': 'marks-pending' },
        h('span', { class: 'muted grow' }, tn('mk.pendingN', marks.pending.length)),
        h('button', {
          type: 'button', class: 'btn sm', 'data-testid': 'marks-forget-pending',
          onclick: busyClick(async () => {
            const n = marks.pending.length;
            if (!(await confirmDialog({ title: t('mk.forgetPendingTitle'), text: tn('mk.forgetPendingText', n), confirmLabel: t('mk.forgetPending'), danger: true }))) return;
            marks = await write((m) => ({ ...m, pending: [] }));
            render();
            toast(t('mk.forgotPending'));
          }),
        }, t('mk.forgetPending'))) : null,
      h('div', { class: 'head-actions' }, newBtn)].filter(Boolean));
  }

  const unsubscribe = store.onChange((changes) => {
    if (disposed || !changes[store.KEYS.marks]) return;
    marks = marksOf(changes[store.KEYS.marks].newValue);
    render();
  });
  readMarks().then((m) => {
    marks = m;
    render();
  }, () => render());
  render();
  return { el, dispose() { disposed = true; unsubscribe?.(); } };
}
