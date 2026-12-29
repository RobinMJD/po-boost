// The companies PO Boost lists (1.71, lib/companies.js): their choice in Settings & help (General), the company filter of
// the Finance pages and of Purchase orders (1.84: any set of the companies listed, companyPicker), and how a company is
// named ("CODE - NAME").
import { h, icon } from './dom.js';
import { pickList } from './list-field.js';
import { toast, busyClick } from './components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import { companyLabel, companiesSetting, scopeCompanies, picksIn, pickedScope } from '../lib/companies.js';
import { recall, remember } from '../lib/prefs-memory.js';

// "CODE - NAME" when Talentia named it, else the code.
export function companyText(ctx, code) {
  const c = (ctx.companyChoices?.() || []).find((x) => x.code === String(code ?? ''));
  return c ? companyLabel(c) : String(code ?? '');
}

// The companies of a scope in a page's subtitle: "company 999001", "companies 999001, 999002" (`key`: another text).
export function scopeText(scope, key = 'hm.company') {
  const codes = scopeCompanies(scope);
  return tn(key, codes.length || 1, { company: codes.join(', ') || '—' });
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

// A company filter (1.84; 1.97: a list like the others, ui/list-field.js): the companies listed, ticked, "All companies" and
// "Only this one". What is ticked counts once the list closes (Done, Escape, a click elsewhere, the focus leaving it): long
// lists are filtered once, not at each tick. "All companies" and "Only this one" count at once. The last company ticked
// stays ticked. `picks()`: the choice kept; `onChange(next)`: the choice made ([] = all).
// `compact`: an icon only while every company counts (Purchase orders, 1.73), the choice beside it otherwise.
export function companyPicker(ctx, { testId, picks, onChange, compact = false }) {
  const listed = () => scopeCompanies(ctx.scope?.() || '');
  const current = () => picksIn(picks(), ctx.scope?.() || '');
  // What the list ticks: every company for [] (all); and back, sorted.
  const ticks = (now) => (now.length ? now : listed());
  const picked = (codes) => picksIn(codes, ctx.scope?.() || '');
  const list = pickList({
    testId, id: testId, multiple: true, lazy: true, all: false, done: true, value: ticks(current()),
    cls: 'co-pick-wrap', fieldCls: compact ? 'btn orders-company co-pick' : 'input co-pick', glyph: 'building',
    options: () => [{ value: '*', label: t('co.all'), whole: true }, ...listed().map((code) => ({ value: code, label: companyText(ctx, code) }))],
    only: { label: t('co.only'), tip: (o) => t('co.onlyTip', { company: o.label }) },
    keepOne: () => toast(t('co.atLeastOne'), 'info', 4000),
    said: (codes) => picksText(ctx, picked(codes), { short: compact }),
    onDraw: (field, codes) => {
      const now = picked(codes);
      field.dataset.value = now.join(',');
      field.title = `${t('co.filterTip')}: ${picksLong(ctx, now)}`;
      field.setAttribute('aria-label', `${t('co.filter')}: ${picksLong(ctx, now)}`);
      field.classList.toggle('on', now.length > 0);
      field.classList.toggle('icon-only', compact && !now.length);
    },
    label: t('co.filter'),
    onChange: (codes) => onChange?.(picked(codes)),
  });
  return { el: list.el, sync: () => { if (list.isOpen) list.refresh(); else list.value = ticks(current()); }, close: () => list.close() };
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
