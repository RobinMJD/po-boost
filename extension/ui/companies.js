// The companies PO Boost lists (1.71, lib/companies.js): their choice in Settings & help (General), the company filter of
// the Finance pages and of Purchase orders (1.84: any set of the companies listed, companyPicker), and how a company is
// named ("CODE - NAME").
import { h, icon } from './dom.js';
import { toast, busyClick } from './components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import { companyLabel, companiesSetting, scopeCompanies, companyPicks, picksIn, pickedScope, togglePick } from '../lib/companies.js';
import { recall, remember } from '../lib/prefs-memory.js';

// "CODE - NAME" when Talentia named it, else the code.
export function companyText(ctx, code) {
  const c = (ctx.companyChoices?.() || []).find((x) => x.code === String(code ?? ''));
  return c ? companyLabel(c) : String(code ?? '');
}

// Whether the lists hold several companies (their column and filter then show).
export const manyCompanies = (ctx) => scopeCompanies(ctx.scope?.() || '').length > 1;

// A company filter's choice said plainly (1.84): "All companies", one company ("CODE - NAME", its code when `short`), two
// by their codes ("C01, C02"), more by their number ("3 companies").
export function picksText(ctx, picks, { short = false } = {}) {
  if (!picks.length) return t('co.all');
  if (picks.length === 1) return short ? picks[0] : companyText(ctx, picks[0]);
  return picks.length === 2 ? picks.join(', ') : tn('co.count', picks.length);
}
// Every company of the choice by name, for a tooltip and screen readers.
export const picksLong = (ctx, picks) => (picks.length ? picks.map((c) => companyText(ctx, c)).join(', ') : t('co.all'));

// The companies the Finance pages count, picked in their filter among those listed ([] = all of them).
export const financePicks = (ctx) => picksIn(recall('finance.company'), ctx.scope?.() || '');
// The scope the Finance pages count (1.71; 1.84: any set): the companies picked while listed, else all those listed.
export const financeCompany = (ctx) => pickedScope(recall('finance.company'), ctx.scope?.() || '');

// The picker open, kept while its page draws it again (a list read meanwhile): its filter (testId) and what is ticked.
let opened = null;

// A company filter (1.84): a button saying the choice ("3 companies"), opening the companies listed with a checkbox each,
// "All companies" and "Only this one". What is ticked counts once the list closes (Done, Escape, a click elsewhere, the
// focus leaving it): long lists are filtered once, not at each tick. "All companies" and "Only this one" count at once.
// The last company ticked stays ticked. `picks()`: the choice kept; `onChange(next)`: the choice made ([] = all).
// `compact`: an icon only while every company counts (Purchase orders, 1.73), the choice beside it otherwise.
export function companyPicker(ctx, { testId, picks, onChange, compact = false }) {
  const listed = () => scopeCompanies(ctx.scope?.() || '');
  const current = () => picksIn(picks(), ctx.scope?.() || '');
  const panelId = `${testId}-list`;
  const btn = h('button', {
    type: 'button', class: compact ? 'btn orders-company co-pick' : 'btn co-pick', 'data-testid': testId,
    'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': panelId,
  });
  const panel = h('div', { class: 'menu co-pick-menu', id: panelId, role: 'group', 'aria-label': t('co.filter'), 'data-testid': `${testId}-menu`, hidden: true });
  const wrap = h('div', { class: 'menu-wrap co-pick-wrap' }, btn, panel);
  let draft = null;

  function sync() {
    const now = current();
    const words = picksText(ctx, now, { short: compact });
    btn.dataset.value = now.join(',');
    btn.title = `${t('co.filterTip')}: ${picksLong(ctx, now)}`;
    btn.setAttribute('aria-label', `${t('co.filter')}: ${picksLong(ctx, now)}`);
    btn.classList.toggle('on', now.length > 0);
    btn.replaceChildren(...(compact
      ? [icon('building', { size: 16 }), now.length ? h('span', { class: 'co-pick-text', 'data-testid': `${testId}-text` }, words) : null]
      : [icon('building', { size: 16 }), h('span', { class: 'co-pick-text', 'data-testid': `${testId}-text` }, words), icon('chevronDown', { size: 14, cls: 'co-pick-caret' })]).filter(Boolean));
    btn.classList.toggle('icon-only', compact && !now.length);
  }

  const boxes = () => [...panel.querySelectorAll('input[type="checkbox"]')];
  function drawPanel() {
    const all = listed();
    const ticked = new Set(draft.length ? draft : all);
    const allBox = h('input', {
      type: 'checkbox', 'data-testid': `${testId}-all`, checked: !draft.length,
      onchange: (e) => {
        if (!e.target.checked) {
          e.target.checked = true;
          return;
        }
        draft = [];
        close();
      },
    });
    allBox.indeterminate = draft.length > 0;
    panel.replaceChildren(
      h('label', { class: 'co-pick-row co-pick-all' }, allBox, h('b', null, t('co.all'))),
      h('div', { class: 'menu-sep', role: 'separator' }),
      h('div', { class: 'co-pick-list' }, ...all.map((code) => {
        const label = companyText(ctx, code);
        const box = h('input', {
          type: 'checkbox', 'data-testid': `${testId}-${code}`, 'data-company': code, checked: ticked.has(code),
          onchange: (e) => {
            const next = togglePick(draft, code, e.target.checked, all);
            if (!e.target.checked && next.join() === draft.join() && draft.length <= 1) {
              e.target.checked = true;
              toast(t('co.atLeastOne'), 'info', 4000);
              return;
            }
            draft = next;
            allBox.checked = !draft.length;
            allBox.indeterminate = draft.length > 0;
            if (opened?.testId === testId) opened.draft = draft;
          },
        });
        return h('div', { class: 'co-pick-row' },
          h('label', { class: 'grow' }, box, h('span', null, label)),
          h('button', {
            type: 'button', class: 'btn ghost sm co-only', 'data-testid': `${testId}-only-${code}`, title: t('co.onlyTip', { company: label }),
            'aria-label': t('co.onlyTip', { company: label }),
            onclick: () => {
              draft = all.length > 1 ? [code] : [];
              close();
            },
          }, t('co.only')));
      })),
      h('div', { class: 'co-pick-foot' },
        h('button', { type: 'button', class: 'btn sm primary', 'data-testid': `${testId}-done`, onclick: () => close() }, t('g.done'))));
  }

  // Listeners on the page while open; a picker drawn again in its place lets go of them.
  function onDocMouseDown(e) {
    if (!wrap.isConnected) return detach();
    if (!wrap.contains(e.target)) close({ focus: false });
  }
  function onKey(e) {
    if (!wrap.isConnected) return detach();
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = boxes();
    const i = list.indexOf(document.activeElement);
    if (i < 0 && !panel.contains(document.activeElement)) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length - 1 : i - 1);
    list[next].focus();
  }
  function onFocusOut(e) {
    if (panel.hidden || !e.relatedTarget || wrap.contains(e.relatedTarget)) return;
    close({ focus: false });
  }
  function detach() {
    document.removeEventListener('mousedown', onDocMouseDown);
    document.removeEventListener('keydown', onKey, true);
  }

  function open(kept = null, { focus = true } = {}) {
    draft = kept || current();
    opened = { testId, draft, wrap };
    drawPanel();
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKey, true);
    if (focus) (boxes().find((b) => b.checked && b.dataset.company) || boxes()[0])?.focus();
  }
  function close({ focus = true } = {}) {
    if (panel.hidden) return;
    detach();
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (opened?.testId === testId) opened = null;
    const next = companyPicks(draft);
    draft = null;
    if (focus) btn.focus();
    if (next.join() !== current().join()) onChange?.(next);
    if (wrap.isConnected) sync();
  }
  btn.addEventListener('click', () => (panel.hidden ? open() : close()));
  wrap.addEventListener('focusout', onFocusOut);
  sync();
  // Drawn again while open (its page redrawn): open again with what was ticked.
  // (Its page gives the focus back to the same checkbox, ui/dom.js keepFocus.)
  // Drawn while the one it replaces is still on the page: a redraw. Its page left meanwhile: closed.
  if (opened?.testId === testId && opened.wrap.isConnected) open(opened.draft, { focus: false });
  else if (opened?.testId === testId) opened = null;
  return { el: wrap, sync, close: () => close({ focus: false }) };
}

// The Finance pages' company filter (1.84: any set of the companies listed); nothing with one company. Remembered for
// every Finance page.
export function financeCompanyFilter(ctx, { testId = 'fin-company', onChange } = {}) {
  if (!manyCompanies(ctx)) return null;
  const picker = companyPicker(ctx, {
    testId, picks: () => recall('finance.company'),
    onChange: (next) => {
      remember('finance.company', next.length ? next : null);
      onChange?.(next);
    },
  });
  // Several companies counted: each PO's amount is in its company's currency, added as it is (never converted).
  // Said by an ⓘ beside it, its words on hover and for screen readers (1.74.1: no loose text among the filters).
  const many = financePicks(ctx).length !== 1;
  return h('span', { class: 'co-filter-wrap' }, h('span', { class: 'ov-period co-filter' }, picker.el),
    many ? h('span', { class: 'co-note', 'data-testid': `${testId}-note`, title: t('co.sumNote'), tabindex: '0' }, icon('info', { size: 14 }), h('span', { class: 'sr-only' }, t('co.sumNote'))) : null);
}

// Settings & help, General: the companies to list, each "CODE - NAME", all of them by default; at least one.
export function companiesCard(ctx) {
  const card = h('div', { class: 'card', 'data-testid': 'companies-card' });
  const draw = () => {
    const choices = ctx.companyChoices?.() || [];
    const service = ctx.service;
    const connected = service.state.status === 'connected';
    const chosen = companiesSetting(ctx.settings.companies);
    const ticked = (code) => !chosen || chosen.includes(code);
    const refused = service.state.companiesRefused || [];
    const save = busyClick(async () => {
      const boxes = [...card.querySelectorAll('input[data-company]')];
      const on = boxes.filter((b) => b.checked).map((b) => b.dataset.company);
      if (!on.length) {
        toast(t('co.atLeastOne'), 'bad', 5000);
        draw();
        return;
      }
      await ctx.saveSettings({ companies: on.length === boxes.length ? null : on });
      toast(t('co.saved', { n: on.length }));
      draw();
    }, { quiet: true });
    const list = choices.length
      ? h('div', { class: 'co-list', role: 'group', 'aria-labelledby': 'co-title' }, ...choices.map((c) => h('label', { class: 'pref-check' },
        h('input', { type: 'checkbox', checked: ticked(c.code), 'data-company': c.code, 'data-testid': `company-choice-${c.code}`, onchange: save }),
        h('span', null, h('b', null, companyLabel(c)),
          c.code === service.state.user?.company ? h('span', { class: 'help' }, t('co.yours')) : null,
          refused.includes(c.code) ? h('span', { class: 'help warn-text', 'data-testid': `company-refused-${c.code}` }, t('co.refused')) : null))))
      : h('p', { class: 'muted', 'data-testid': 'companies-none' }, connected ? t('co.noneConnected', { code: service.company }) : t('co.noneSignedOut'));
    const refresh = h('button', {
      type: 'button', class: 'btn sm', 'data-testid': 'companies-refresh', disabled: !connected, title: connected ? '' : t('co.refreshSignedOut'),
      onclick: busyClick(async () => {
        try {
          const got = await service.refreshCompanyChoices();
          toast(got?.length ? tn('co.refreshed', got.length) : t('co.refreshNone'), got?.length ? 'ok' : 'info');
        } catch (err) {
          toast(errorText(err), 'bad', 6000);
        }
        draw();
      }),
    }, icon('refresh', { size: 14 }), t('co.refresh'));
    card.replaceChildren(
      h('h3', { id: 'co-title' }, icon('building'), t('co.title')),
      h('p', null, t('co.text')),
      list,
      h('p', { class: 'help' }, t('co.slow')),
      h('div', { class: 'head-actions' }, refresh));
  };
  draw();
  return { el: card, draw };
}
