// Accessible async combobox. Only values returned by Talentia (or explicitly allowed codes)
// can be selected: free text is never accepted as a value.
import { h, icon, clear, debounce } from './dom.js';
import { listPanel } from './list-panel.js';
import { marked } from './list-field.js';
import { foldText, wordsOf, hasWords } from '../lib/list-search.js';
import { t } from '../lib/i18n.js';

let uid = 0;

export function createCombobox(opts) {
  const {
    placeholder = '', minChars = 2, search, loadAll, recent, allowCustomCode, onChange,
    leadingIcon = 'search', testId, searchText = null, decorate = null, label = null,
    // (1.100) `listAll()`: { items, total }, shown as the list opens, the recently used first; read again when `listKey()`
    // changes. A total above what it gave: the list says so, and `search` finds the others as one types.
    listAll = null, listKey = null, allLabel = null, partialNote = null,
  } = opts;
  // (1.88) `searchText(item)`: more text an item is found by; `decorate(item, query)`: { el, title } drawn under its label
  // (null: none), the option as before.
  // Found as in every list (lib/list-search.js): each word typed, anywhere in it, case and accents aside.
  const found = (it, q) => hasWords(foldText(`${it.code} ${it.label} ${searchText?.(it) || ''}`), wordsOf(q));
  const id = `cb${++uid}`;
  let value = opts.value || null;
  let disabled = !!opts.disabled;
  let items = [];
  let active = -1;
  let open = false;
  let seq = 0;
  let allCache = null;
  let listCache = null;
  let lastQuery = '';
  const complete = () => !!listCache && listCache.total <= listCache.items.length;

  const input = h('input', {
    type: 'text', id: `${id}-input`, role: 'combobox', autocomplete: 'off', spellcheck: 'false',
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, 'aria-label': label, placeholder,
    'data-testid': testId ? `${testId}-input` : null,
  });
  const status = h('span', { class: 'combo-status' });
  const box = h('div', { class: 'combo-box' });
  const pop = h('div', { class: 'combo-pop', id: `${id}-list`, role: 'listbox', 'data-testid': testId ? `${testId}-list` : null });
  const root = h('div', { class: 'combo', 'data-testid': testId || null }, box);
  const panel = listPanel({ root, anchor: box, onAway: () => leave() });
  panel.el.append(pop);
  root.append(panel.el);

  // The chosen item in full (1.98: its label may be shortened), and what a click does.
  const chosenTitle = () => {
    const label = String(value.label || value.code || '');
    const whole = value.code && !label.includes(value.code) ? `${label} (${value.code})` : label;
    return disabled ? whole : `${whole} · ${t('f.change')}`;
  };

  // A name or code with no room (1.99): in full in PO Boost's tooltip, which the keyboard's focus shows too.
  function tipIfCut(btn) {
    const lbl = btn.querySelector('.lbl');
    const code = btn.querySelector('.code');
    const cut = lbl.scrollWidth > lbl.clientWidth || (!!code && code.offsetTop >= lbl.offsetTop + lbl.offsetHeight);
    btn.setAttribute(cut ? 'data-tip' : 'title', chosenTitle());
    btn.removeAttribute(cut ? 'title' : 'data-tip');
  }

  function renderBox() {
    clear(box);
    box.className = 'combo-box' + (disabled ? ' disabled' : '') + (value ? ' selected' : '');
    if (value && !open) {
      const btn = h('button', {
        type: 'button', class: 'combo-selected', disabled, title: chosenTitle(),
        'data-testid': testId ? `${testId}-selected` : null,
        onclick: () => startSearch(), onmouseover: (e) => tipIfCut(e.currentTarget), onfocus: (e) => tipIfCut(e.currentTarget),
      },
      h('span', { class: 'combo-line' },
        icon(value.unverified ? 'alert' : 'check', { cls: value.unverified ? 'warn-ic' : 'chk', size: 16 }),
        h('span', { class: 'lbl' }, value.label || value.code),
        value.code ? h('span', { class: 'code' }, value.code) : null));
      box.append(btn);
      if (!disabled) {
        box.append(h('button', {
          type: 'button', class: 'btn ghost sm', 'aria-label': t('f.change'), title: t('f.change'),
          onclick: (e) => { e.stopPropagation(); setValue(null, true); startSearch(); },
        }, icon('x', { size: 14 })));
      }
    } else {
      input.disabled = disabled;
      box.append(icon(leadingIcon, { size: 16 }), input, status);
    }
  }

  function setOpen(next) {
    open = next;
    if (next) panel.open();
    else panel.close();
    input.setAttribute('aria-expanded', String(next));
    if (!next) {
      active = -1;
      input.removeAttribute('aria-activedescendant');
    }
  }

  function renderMessage(text, { spinner = false, retry = null } = {}) {
    clear(pop);
    queueMicrotask(() => panel.place());
    pop.append(h('div', { class: 'combo-msg' }, spinner ? h('span', { class: 'spinner' }) : icon('info', { size: 16 }), h('span', null, text),
      retry ? h('button', { type: 'button', class: 'btn sm', 'aria-label': t('s.retry'), title: t('s.retry'), onmousedown: (e) => e.preventDefault(), onclick: retry }, icon('refresh', { size: 14 })) : null));
  }

  // `groups`: [{ label, items }] instead of `list`; `note` above them, `loading` under them.
  function renderItems(list, query, { group, custom, groups = null, note = null, loading = false } = {}) {
    items = groups ? groups.flatMap((g) => g.items) : list;
    clear(pop);
    queueMicrotask(() => panel.place());
    if (note) pop.append(h('div', { class: 'combo-note' }, note));
    let i = 0;
    for (const g of groups || [{ label: group, items: list }]) {
      if (g.label && g.items.length) pop.append(h('div', { class: 'combo-group' }, g.label));
      for (const it of g.items) pop.append(option(it, i++, query));
    }
    if (custom) {
      items = [...items, custom];
      pop.append(h('div', {
        class: 'combo-opt', role: 'option', id: `${id}-opt-${i}`, 'aria-selected': String(i === active),
        onmousedown: (e) => e.preventDefault(), onclick: () => choose(custom),
      }, icon('edit', { size: 14 }), h('span', { class: 'main-l' }, t('f.useCode', { code: custom.code }))));
    }
    if (loading) pop.append(h('div', { class: 'combo-msg' }, h('span', { class: 'spinner' }), h('span', null, t('f.loading'))));
    else if (!items.length) renderMessage(t('f.noResults'));
  }

  function option(it, i, query) {
    const deco = decorate?.(it, query) || null;
    const label = h('span', { class: 'main-l' }, marked(it.label, query));
    return h('div', {
      class: `combo-opt${deco ? ' decorated' : ''}`, role: 'option', id: `${id}-opt-${i}`, 'aria-selected': String(i === active),
      'data-code': it.code, title: deco?.title || null,
      onmousedown: (e) => e.preventDefault(),
      onclick: () => choose(it),
    }, deco ? h('span', { class: 'opt-text' }, label, deco.el) : label, it.hint ? h('span', { class: 'muted mono' }, it.hint) : null,
    h('span', { class: 'code' }, marked(it.code, query)));
  }

  function moveActive(delta) {
    if (!items.length) return;
    active = (active + delta + items.length) % items.length;
    pop.querySelectorAll('.combo-opt').forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
    const el = pop.querySelector(`#${id}-opt-${active}`);
    if (el) {
      input.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    }
  }

  // The whole list (listAll): as it opens, the recently used then the others; typed, those it matches, and Talentia's
    // own matches when it holds more than it gave.
  async function runList(q, my) {
    const key = listKey?.() ?? '';
    if (!listCache || listCache.key !== key) {
      listCache = null;
      renderMessage(t('f.loading'), { spinner: true });
      const res = await listAll();
      if (my !== seq) return;
      listCache = { key, items: res.items, total: res.total };
    }
    const all = listCache.items;
    if (!q) {
      const rec = recent ? await recent() : [];
      if (my !== seq) return;
      const byCode = new Map(all.map((it) => [it.code, it]));
      // A recently used one Talentia does not list is another company's, unless the list is partial.
      const recents = rec.map((r) => byCode.get(r.code) || (complete() ? null : r)).filter(Boolean);
      const seen = new Set(recents.map((r) => r.code));
      const rest = all.filter((it) => !seen.has(it.code));
      active = -1;
      return renderItems(null, '', {
        groups: [{ label: t('f.recent'), items: recents }, { label: recents.length ? allLabel : null, items: rest }],
        note: complete() ? null : partialNote?.(all.length, listCache.total),
      });
    }
    const local = all.filter((it) => found(it, q));
    active = local.length ? 0 : -1;
    if (complete()) return renderItems(local, q);
    renderItems(local, q, { loading: true });
    const res = await search(q);
    if (my !== seq) return;
    const codes = new Set(local.map((it) => it.code));
    const list = [...local, ...res.items.filter((it) => !codes.has(it.code))];
    const total = Math.max(res.total, list.length);
    const chosen = items[active]?.code;
    active = Math.max(list.findIndex((it) => it.code === chosen), list.length ? 0 : -1);
    renderItems(list, q, { note: total > list.length ? t('f.matchesShown', { shown: list.length, total }) : null });
  }

  async function runQuery(query) {
    const my = ++seq;
    lastQuery = query;
    const q = query.trim();
    try {
      if (listAll) return await runList(q, my);
      if (loadAll) {
        if (!allCache) {
          renderMessage(t('f.loading'), { spinner: true });
          allCache = await loadAll();
          if (my !== seq) return;
        }
        const list = (allCache.items || allCache).filter((it) => found(it, q));
        if (allCache.unavailable && !list.length) return renderFallback(q);
        active = list.length ? 0 : -1;
        return renderItems(list.slice(0, 50), q);
      }
      if (q.length < minChars) {
        const rec = recent ? await recent() : [];
        if (my !== seq) return;
        if (rec.length) {
          active = -1;
          return renderItems(rec, '', { group: t('f.recent') });
        }
        return renderMessage(t('f.searchMore', { n: minChars }));
      }
      // One spinner: in the list being searched (the field shows none meanwhile).
      renderMessage(t('f.loading'), { spinner: true });
      const res = await search(q);
      if (my !== seq) return;
      status.replaceChildren();
      if (res?.unavailable) return renderFallback(q);
      active = res.items.length ? 0 : -1;
      renderItems(res.items, q);
    } catch (err) {
      if (my !== seq) return;
      status.replaceChildren();
      if (loadAll) allCache = null;
      listCache = null;
      renderMessage(t('f.lookupError'), { retry: () => runQuery(lastQuery) });
      opts.onError?.(err);
    }
  }

  async function renderFallback(q) {
    const rec = recent ? await recent() : [];
    const list = rec.filter((it) => found(it, q));
    const custom = allowCustomCode && allowCustomCode() && q && /^[\w.-]{1,15}$/.test(q) && !list.some((i) => i.code.toUpperCase() === q.toUpperCase())
      ? { code: q.toUpperCase(), label: q.toUpperCase(), unverified: true } : null;
    active = list.length || custom ? 0 : -1;
    renderItems(list, q, { group: list.length ? t('f.recent') : null, custom });
  }

  const debounced = debounce(runQuery, 250);

  function startSearch() {
    if (disabled) return;
    setOpen(true);
    renderBox();
    input.value = '';
    input.focus();
    runQuery('');
  }

  function choose(it) {
    setValue({ code: it.code, label: it.label, ...(it.unverified ? { unverified: true } : {}), ...(it.extra || {}) }, true);
    setOpen(false);
    renderBox();
  }

  function setValue(v, fromUser = false) {
    value = v ? { ...v } : null;
    if (!open) renderBox();
    if (fromUser) onChange?.(value);
  }

  input.addEventListener('input', () => {
    if (!open) setOpen(true);
    debounced(input.value);
  });
  input.addEventListener('focus', () => {
    if (!open) {
      setOpen(true);
      runQuery(input.value);
    }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); moveActive(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
    else if (e.key === 'Enter') {
      // Typed faster than the list follows: search now, never pick from the list of the text before.
      if (open && input.value !== lastQuery) {
        debounced.cancel();
        runQuery(input.value);
        if (!(loadAll && allCache) && !(listAll && complete())) return e.preventDefault();
      }
      if (open && active >= 0 && items[active]) { e.preventDefault(); choose(items[active]); }
    } else if (e.key === 'Escape') {
      // The list closes, not the dialog around it.
      if (open) {
        e.preventDefault();
        e.stopPropagation();
      }
      setOpen(false);
      renderBox();
    }
  });
  function leave() {
    if (!open) return;
    debounced.cancel();
    seq++;
    setOpen(false);
    renderBox();
  }
  input.addEventListener('blur', () => {
    setTimeout(() => { if (!root.contains(document.activeElement)) leave(); }, 120);
  });

  renderBox();

  return {
    el: root,
    get value() { return value; },
    setValue: (v) => setValue(v, false),
    setDisabled(d) {
      if (disabled === !!d) return;
      disabled = !!d;
      if (d) setOpen(false);
      if (!open) renderBox();
    },
    resetCache() { allCache = null; listCache = null; },
    focus() { if (value) root.querySelector('.combo-selected')?.focus(); else input.focus(); },
  };
}
