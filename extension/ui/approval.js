// VDoc in the UI: its reading state on the orders page (chip and banner), and the budget figures of an order's page.
// Who approves what is part of a PO's timeline (ui/lifecycle.js). All text goes through textContent.
import { h, icon, clear } from './dom.js';
import { busyClick } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney } from '../lib/format.js';
import { timeOf } from './lifecycle.js';
import { VDOC_FAILED } from '../lib/vdoc/settings.js';

// Small VDoc state next to the page's tools. `calm`: another part of the page shows the wait, so no spinner here.
export function renderVdocChip(ctx, el, { calm = false } = {}) {
  clear(el);
  const st = ctx.vdoc?.enabled ? ctx.vdoc.state : null;
  el.hidden = !st || st.status === 'idle';
  if (el.hidden) return;
  el.dataset.status = st.status;
  el.className = `vd-chip ${st.status}`;
  if (st.status === 'loading') el.append(calm ? icon('clock', { size: 12 }) : h('span', { class: 'spinner' }), t('vd.chipLoading'));
  else if (st.status === 'ok') el.append(icon('check', { size: 12 }), t('vd.chipOk', { time: timeOf(st.at) }));
  else if (st.status === 'signed_out') el.append(icon('lock', { size: 12 }), t('vd.chipSignedOut'));
  else el.append(icon('alert', { size: 12 }), t(st.status === 'other_user' ? 'vd.chipOtherUser' : 'vd.chipError'));
}

// Whom VDoc named, and in which of its sessions (`otherUser`, lib/vdoc/service.js), as an element's data.
const tagOf = (named) => (named ? `${named.session} ${named.user}` : '');

// VDoc signed in as somebody else (1.100): sign in as oneself, or say that the name `said` shows is one's own. That name,
// in the session VDoc gave it in, is all the button confirms (1.100.2), and its tag: the focus never goes from one name's
// button to another's. `stale()`: draws again what is no longer VDoc's. `done()`: once confirmed, where nothing else does.
export const otherUserButtons = (ctx, said, { connect = () => ctx.connectVdoc(), stale, done } = {}) => [
  h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'vdoc-connect', onclick: busyClick(connect) }, icon('login', { size: 14 }), t('vd.signIn')),
  h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'vdoc-this-is-me', 'data-tag': tagOf(said.otherUser),
    onclick: busyClick(async () => { if (await ctx.vdoc.thatIsMe(said.otherUser)) await done?.(); else await stale?.(); }),
  }, icon('check', { size: 14 }), t('vd.thisIsMe')),
];

// What the user can do when VDoc cannot be read: connect, or try again. Hidden otherwise.
export function renderVdocBanner(ctx, el, { poNumbers }) {
  const st = ctx.vdoc?.enabled ? ctx.vdoc.state : null;
  const status = st?.status;
  // While VDoc is read again, the banner stays as it is (the clicked button shows its progress); the answer updates it.
  // One naming somebody who is no longer VDoc's user, or was in another session, goes at once (1.100.2).
  if (status === 'loading' && !el.hidden && (!el.dataset.user || el.dataset.user === tagOf({ user: st.user, session: ctx.vdoc.session }))) return;
  clear(el);
  el.hidden = !VDOC_FAILED.includes(status);
  delete el.dataset.user;
  if (el.hidden) return;
  el.dataset.status = status;
  if (status === 'other_user') el.dataset.user = tagOf(st.otherUser);
  const own = ['signed_out', 'other_user'].includes(status);
  const again = h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'vdoc-check',
    onclick: busyClick(() => ctx.vdoc.refresh({ poNumbers: poNumbers(), force: true })),
  }, icon('refresh', { size: 14 }), t(own ? 'vd.checkAgain' : 'vd.retry'));
  const text = status === 'signed_out' ? t('vd.signedOut') : status === 'other_user' ? errorText(st) : status === 'error' ? t('vd.error') : t('vd.unavailable');
  el.append(h('div', { class: 'banner warn', style: { marginBottom: '14px' } }, icon(status === 'signed_out' ? 'lock' : 'alert'),
    h('div', { class: 'grow' }, h('div', null, text), !own && st.message ? h('div', { class: 'muted', style: { fontSize: '12px' } }, errorText(st)) : null),
    h('div', { class: 'head-actions' },
      ...(status === 'other_user' ? otherUserButtons(ctx, st) : []),
      status === 'signed_out' ? h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'vdoc-connect', onclick: busyClick(() => ctx.connectVdoc()) },
        icon('login', { size: 14 }), t('vd.connect')) : null,
      again)));
}

// Exceeded: nothing left below zero; without that figure, more than 100 % used (a budget used to the full is not over).
export const overBudget = (b) => (b.available != null ? b.available < 0 : (b.usedPct ?? 0) > 100);

function budgetTable(rows, lang, testId) {
  return h('div', { class: 'table-scroll' }, h('table', { class: 'table compact', 'data-testid': testId },
    h('thead', null, h('tr', null, h('th', null, ''), h('th', { class: 'num' }, t('vd.budget')), h('th', { class: 'num' }, t('vd.committed')),
      h('th', { class: 'num' }, t('vd.used')), h('th', { class: 'num' }, t('vd.available')))),
    h('tbody', null, ...rows.map((b) => {
      const over = overBudget(b);
      return h('tr', { class: over ? 'over' : null },
        h('td', null, b.name),
        h('td', { class: 'num' }, b.budget == null ? '—' : displayMoney(b.budget, lang)),
        h('td', { class: 'num' }, b.committed == null ? '—' : displayMoney(b.committed, lang)),
        h('td', { class: 'num' }, b.usedPct == null ? '—' : h('span', { class: over ? 'warn-text' : null }, `${b.usedPct} %`)),
        h('td', { class: 'num' }, b.available == null ? '—' : h('span', { class: over ? 'warn-text' : null }, displayMoney(b.available, lang))));
    }))));
}

// VDoc's budget figures for the PO's cost center / project and category: a warning when one is exceeded (said in full),
// the tables folded under their usage, open when something is over budget.
export function budgetView(doc) {
  const lang = getLanguage();
  const budgets = [...(doc?.budget?.global || []), ...(doc?.budget?.categories || [])];
  if (!budgets.length) return null;
  const over = budgets.filter(overBudget);
  return h('div', { class: 'vd-body', 'data-testid': 'po-budget' },
    over.length ? h('div', { class: 'banner warn', style: { marginBottom: 0 }, 'data-testid': 'po-approval-over-budget' }, icon('alert'),
      h('div', { class: 'grow' }, ...over.map((b) => h('div', null, t('vd.overBudget', { name: b.name, pct: b.usedPct ?? '—', amount: displayMoney(Math.abs(b.available ?? 0), lang) }))))) : null,
    h('details', { class: 'vd-budget', open: over.length > 0, 'data-testid': 'po-approval-budget-box' },
      h('summary', null, t('vd.budgetSummary', { used: budgets.map((b) => `${b.name} ${b.usedPct ?? '—'} %`).join(' · ') })),
      h('div', { class: 'vd-body' },
        doc.budget.global.length ? h('div', null, h('div', { class: 'vd-sub' }, t('vd.budgetGlobal')), budgetTable(doc.budget.global, lang, 'po-approval-budget')) : null,
        doc.budget.categories.length ? h('div', null, h('div', { class: 'vd-sub' }, t('vd.budgetCategories')), budgetTable(doc.budget.categories, lang, 'po-approval-categories')) : null)));
}
