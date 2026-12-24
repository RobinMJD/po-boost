// Accessible async combobox. Only values returned by Talentia (or explicitly allowed codes)
// can be selected: free text is never accepted as a value.
import { h, icon, clear, debounce } from './dom.js';
import { t } from '../lib/i18n.js';

let uid = 0;

export function highlight(text, query) {
  const s = String(text ?? '');
  const q = (query || '').trim();
  if (!q) return [s];
  const idx = s.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return [s];
  return [s.slice(0, idx), h('mark', null, s.slice(idx, idx + q.length)), s.slice(idx + q.length)];
}

export function createCombobox(opts) {
  const {
    placeholder = '', minChars = 2, search, loadAll, recent, allowCustomCode, onChange,
    leadingIcon = 'search', testId, searchText = null, decorate = null, label = null,
  } = opts;
  // (1.88) `searchText(item)`: more text an item is found by; `decorate(item, query)`: { el, title } drawn under its label
  // (null: none), the option as before.
  const haystack = (it) => `${it.code} ${it.label} ${searchText?.(it) || ''}`.toLowerCase();
  // With more text to find an item by, every word of the query anywhere in it, accents aside ("fees it" finds "Fees, IT").
  const fold = (v) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const found = (it, ql) => {
    if (!ql) return true;
    const hay = haystack(it);
    if (hay.includes(ql)) return true;
    if (!searchText) return false;
    const folded = fold(hay);
    return fold(ql).split(/\s+/).filter(Boolean).every((w) => folded.includes(w));
  };
  const id = `cb${++uid}`;
  let value = opts.value || null;
  let disabled = !!opts.disabled;
  let items = [];
  let active = -1;
  let open = false;
  let seq = 0;
  let allCache = null;
  let lastQuery = '';

  const input = h('input', {
    type: 'text', id: `${id}-input`, role: 'combobox', autocomplete: 'off', spellcheck: 'false',
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, 'aria-label': label, placeholder,
    'data-testid': testId ? `${testId}-input` : null,
  });
  const status = h('span', { class: 'combo-status' });
  const box = h('div', { class: 'combo-box' });
  const pop = h('div', { class: 'combo-pop', id: `${id}-list`, role: 'listbox', hidden: true, 'data-testid': testId ? `${testId}-list` : null });
  const root = h('div', { class: 'combo', 'data-testid': testId || null }, box, pop);

  function renderBox() {
    clear(box);
    box.className = 'combo-box' + (disabled ? ' disabled' : '') + (value ? ' selected' : '');
    if (value && !open) {
      const btn = h('button', {
        type: 'button', class: 'combo-selected', disabled, title: t('f.change'),
        'data-testid': testId ? `${testId}-selected` : null,
        onclick: () => startSearch(),
      },
      icon(value.unverified ? 'alert' : 'check', { cls: value.unverified ? 'warn-ic' : 'chk', size: 16 }),
      h('span', { class: 'lbl' }, value.label || value.code),
      value.code ? h('span', { class: 'code' }, value.code) : null);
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
    pop.hidden = !next;
    input.setAttribute('aria-expanded', String(next));
    if (!next) {
      active = -1;
      input.removeAttribute('aria-activedescendant');
    }
  }

  function renderMessage(text, { spinner = false, retry = null } = {}) {
    clear(pop);
    pop.append(h('div', { class: 'combo-msg' }, spinner ? h('span', { class: 'spinner' }) : icon('info', { size: 16 }), h('span', null, text),
      retry ? h('button', { type: 'button', class: 'btn sm', 'aria-label': t('s.retry'), title: t('s.retry'), onmousedown: (e) => e.preventDefault(), onclick: retry }, icon('refresh', { size: 14 })) : null));
  }

  function renderItems(list, query, { group, custom } = {}) {
    items = list;
    clear(pop);
    if (group) pop.append(h('div', { class: 'combo-group' }, group));
    list.forEach((it, i) => {
      const deco = decorate?.(it, query) || null;
      const label = h('span', { class: 'main-l' }, ...highlight(it.label, query));
      pop.append(h('div', {
        class: `combo-opt${deco ? ' decorated' : ''}`, role: 'option', id: `${id}-opt-${i}`, 'aria-selected': String(i === active),
        'data-code': it.code, title: deco?.title || null,
        onmousedown: (e) => e.preventDefault(),
        onclick: () => choose(it),
      }, deco ? h('span', { class: 'opt-text' }, label, deco.el) : label, it.hint ? h('span', { class: 'muted mono' }, it.hint) : null,
      h('span', { class: 'code' }, ...highlight(it.code, query))));
    });
    if (custom) {
      const i = list.length;
      items = [...list, custom];
      pop.append(h('div', {
        class: 'combo-opt', role: 'option', id: `${id}-opt-${i}`, 'aria-selected': String(i === active),
        onmousedown: (e) => e.preventDefault(), onclick: () => choose(custom),
      }, icon('edit', { size: 14 }), h('span', { class: 'main-l' }, t('f.useCode', { code: custom.code }))));
    }
    if (!items.length) renderMessage(t('f.noResults'));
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

  async function runQuery(query) {
    const my = ++seq;
    lastQuery = query;
    const q = query.trim();
    try {
      if (loadAll) {
        if (!allCache) {
          renderMessage(t('f.loading'), { spinner: true });
          allCache = await loadAll();
          if (my !== seq) return;
        }
        const ql = q.toLowerCase();
        const list = (allCache.items || allCache).filter((it) => found(it, ql));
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
      renderMessage(t('f.lookupError'), { retry: () => runQuery(lastQuery) });
      opts.onError?.(err);
    }
  }

  async function renderFallback(q) {
    const rec = recent ? await recent() : [];
    const ql = q.toLowerCase();
    const list = rec.filter((it) => found(it, ql));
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
        if (!loadAll || !allCache) return e.preventDefault();
      }
      if (open && active >= 0 && items[active]) { e.preventDefault(); choose(items[active]); }
    } else if (e.key === 'Escape') {
      setOpen(false);
      renderBox();
    }
  });
  input.addEventListener('blur', () => {
    setTimeout(() => {
      if (root.contains(document.activeElement)) return;
      debounced.cancel();
      seq++;
      setOpen(false);
      renderBox();
    }, 120);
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
    resetCache() { allCache = null; },
    focus() { if (value) root.querySelector('.combo-selected')?.focus(); else input.focus(); },
  };
}
