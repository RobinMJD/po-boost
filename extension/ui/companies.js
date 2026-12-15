// The companies PO Boost lists (1.71, lib/companies.js): their choice in Settings & help (General), the company filter of
// the Finance pages and of Purchase orders, and how a company is named ("CODE - NAME").
import { h, icon } from './dom.js';
import { toast, busyClick } from './components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import { companyLabel, companiesSetting, inScope, scopeCompanies } from '../lib/companies.js';
import { recall, remember } from '../lib/prefs-memory.js';

// "CODE - NAME" when Talentia named it, else the code.
export function companyText(ctx, code) {
  const c = (ctx.companyChoices?.() || []).find((x) => x.code === String(code ?? ''));
  return c ? companyLabel(c) : String(code ?? '');
}

// Whether the lists hold several companies (their column and filter then show).
export const manyCompanies = (ctx) => scopeCompanies(ctx.scope?.() || '').length > 1;

// The company the Finance pages count (1.71): the one chosen in their filter while it is listed, else all those listed
// (their scope key).
export function financeCompany(ctx) {
  const scope = ctx.scope?.() || '';
  const one = recall('finance.company');
  return one && scope.includes(',') && inScope(scope, one) ? one : scope;
}

// The Finance pages' company filter: all companies listed, or one of them; nothing with one company. Remembered for
// every Finance page.
export function financeCompanyFilter(ctx, { testId = 'fin-company', onChange } = {}) {
  if (!manyCompanies(ctx)) return null;
  const now = financeCompany(ctx);
  const select = h('select', {
    class: 'input sm', 'data-testid': testId, 'aria-label': t('co.filter'),
    onchange: (e) => {
      remember('finance.company', e.target.value || null);
      onChange?.(e.target.value);
    },
  }, h('option', { value: '' }, t('co.all')),
  ...scopeCompanies(ctx.scope()).map((code) => h('option', { value: code }, companyText(ctx, code))));
  select.value = now.includes(',') ? '' : now;
  // All of them: each PO's amount is in its company's currency, added as it is.
  // Said by an ⓘ beside it, its words on hover and for screen readers (1.74.1: no loose text among the filters).
  return h('span', { class: 'co-filter-wrap' }, h('label', { class: 'ov-period co-filter', title: t('co.filterTip') }, icon('building', { size: 16 }), select),
    select.value ? null : h('span', { class: 'co-note', 'data-testid': `${testId}-note`, title: t('co.sumNote'), tabindex: '0' }, icon('info', { size: 14 }), h('span', { class: 'sr-only' }, t('co.sumNote'))));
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
