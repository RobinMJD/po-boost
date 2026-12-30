// Invoice payments from VDoc's invoice table (1.98, lib/vdoc/payments.js): what the PO window, the invoices page and
// Budgets show of them. The table is read once and kept (lib/vdoc/service.js), never per PO.
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayNumber, todayIso } from '../lib/format.js';
import { optInOn } from '../lib/features.js';
import { invoiceState, invoiceMatch, companiesByPo } from '../lib/vdoc/payments.js';
import { vdocInvoices } from '../lib/vdoc/settings.js';
import * as store from '../lib/store.js';
import { ledgerOf } from '../lib/ledger.js';
import { orderKey } from '../lib/po-key.js';
import { h, icon } from './dom.js';
import { busyClick } from './components.js';
import { openExternal } from './open.js';
import { connectVdoc } from './po-pdf.js';

// VDoc can be read and the organization settings name the payment columns.
export const paymentsReady = (ctx) => !!(ctx.vdoc?.canRead && vdocInvoices()?.payments);

// An option of the Settings page ('payStatus', 'payToCheck', 'payDelays') turned on and able to work.
export const payOn = (ctx, id) => paymentsReady(ctx) && optInOn(ctx.settings, id);

export function amountText(amount, currency) {
  if (amount == null) return '—';
  if (/^[A-Z]{3}$/.test(currency)) return displayMoney(amount, getLanguage(), currency);
  return `${displayNumber(amount, getLanguage(), 2)} ${currency || ''}`.trim();
}

const stamp = (ts) => `${todayIso(new Date(ts))} ${new Date(ts).toTimeString().slice(0, 5)}`;

const TONES = { paid: 'ok', paymentDated: 'ok', credit: '', overdue: 'bad', unknown: '', due: '', noDue: '', paidUnread: '', dueUnread: '' };

export function stateText(state) {
  if (state.kind === 'overdue') return t(state.days === 1 ? 'pay.state.overdue.one' : 'pay.state.overdue', { n: state.days, date: state.day });
  return t(`pay.state.${state.kind}`, { date: state.day || '—' });
}

export const stateChip = (state) => h('span', { class: `chip pay-chip ${TONES[state.kind]}`.trim(), 'data-testid': 'pay-state', 'data-kind': state.kind }, stateText(state));

export const repeatedNote = (row) => (row.repeated ? h('span', { class: 'sub', 'data-testid': 'pay-repeated' }, t('pay.repeated', { n: row.repeated })) : null);

// The invoice's page in VDoc, in a new tab.
export function invoiceLink(ctx, row) {
  const label = row.number || t('pay.invoiceNoNumber');
  const url = ctx.vdoc?.invoiceUrl?.(row.path);
  if (!url) return h('span', null, label);
  return h('a', {
    href: url, target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'pay-invoice-link', title: t('pay.openInvoice'),
    onclick: (e) => {
      e.preventDefault();
      openExternal(url);
    },
  }, label);
}

// What a figure covers: the fiscal years of the rows it is made of, and when VDoc's table was last read for each.
export function coverageText({ rows, readAt }) {
  const dates = new Map();
  for (const r of rows || []) if (r.fy) dates.set(r.fy, Math.min(dates.get(r.fy) ?? Infinity, r.readAt || readAt || 0));
  const years = [...dates.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const when = (ts) => (ts ? stamp(ts) : '—');
  if (!years.length) return t('pay.coverage.none', { at: when(readAt) });
  const each = years.map((y) => when(dates.get(y)));
  if (new Set(each).size === 1) return t(years.length > 1 ? 'pay.coverage.years' : 'pay.coverage', { years: years.join(', '), at: each[0] });
  return t('pay.coverage.each', { list: years.map((year, i) => t('pay.coverage.year', { year, at: each[i] })).join('; ') });
}

// Resolves once Talentia says who the user is, or that it won't, or `signal` ends the wait.
function talentiaKnown(service, signal) {
  return new Promise((resolve) => {
    const settled = () => signal.aborted || !!service?.state?.requester || !['idle', 'connecting'].includes(service?.state?.status);
    if (!service?.addEventListener || settled()) return resolve();
    const check = () => {
      if (!settled()) return;
      service.removeEventListener('state', check);
      signal.removeEventListener('abort', check);
      resolve();
    };
    service.addEventListener('state', check);
    signal.addEventListener('abort', check);
  });
}

// The invoices for one page: what was read before at once, then VDoc's table (its kept copy when recent; `force` reads
// it again). `onChange(state)`: { status: 'reading' | 'ok' | 'signed_out' | …, rows, readAt }. When Talentia or VDoc names
// another person, what was shown goes at once and is read again for them (1.100). After `stop()`, nothing is read nor told,
// even by a sign-in that ends later.
export function createPayments(ctx, onChange) {
  let state = { status: 'reading', rows: null, readAt: null };
  let run = 0;
  let stopped = false;
  // The load under way: a newer one, or `stop()`, ends its wait.
  let loading = null;
  let person = ctx.vdoc.personChanges;
  const set = (next) => {
    state = next;
    onChange(state);
  };
  const rowsOf = (saved) => ({ rows: saved?.rows ?? null, readAt: saved?.readAt ?? null });
  const failedOf = ({ status, message, i18n }) => ({ status, message, i18n });
  // A read that failed, with the saved ones: looked up again, as they are shown only when they are known to be this
  // user's, which may be told since. Resolves to whether nothing more is to come: there are some, or another load began.
  async function showFailed(mine, res) {
    const now = await ctx.vdoc.savedPayments();
    if (mine !== run) return true;
    set({ ...failedOf(res), ...rowsOf(now) });
    return !!now;
  }
  async function load({ force = false } = {}) {
    if (stopped) return;
    const mine = ++run;
    loading?.abort();
    loading = new AbortController();
    const { signal } = loading;
    person = ctx.vdoc.personChanges;
    const saved = await ctx.vdoc.savedPayments();
    if (mine !== run) return;
    set({ status: 'reading', ...rowsOf(saved) });
    const res = await ctx.vdoc.readPayments({ force });
    if (mine !== run) return;
    if (res.status === 'ok') {
      set(res);
      if (res.known) return;
      // Read before anyone was known, so kept for nobody: read again for the person Talentia names, once it does.
      await talentiaKnown(ctx.service, signal);
      if (mine !== run || !ctx.vdoc.someoneKnown) return;
      const again = await ctx.vdoc.readPayments();
      if (mine !== run) return;
      if (again.status === 'ok') set(again);
      else await showFailed(mine, again);
      return;
    }
    if (await showFailed(mine, res)) return;
    await talentiaKnown(ctx.service, signal);
    if (mine !== run) return;
    const later = await ctx.vdoc.savedPayments();
    if (mine === run && later) set({ ...failedOf(res), ...rowsOf(later) });
  }
  async function connect() {
    if (await connectVdoc(ctx)) await load({ force: true });
  }
  const onPerson = () => {
    if (!run || ctx.vdoc.personChanges === person) return;
    person = ctx.vdoc.personChanges;
    set({ status: 'reading', rows: null, readAt: null });
    load();
  };
  const told = [[ctx.service, 'state'], [ctx.vdoc, 'change']];
  for (const [from, type] of told) from?.addEventListener?.(type, onPerson);
  return {
    get state() { return state; },
    load,
    connect,
    stop() {
      stopped = true;
      run += 1;
      loading?.abort();
      for (const [from, type] of told) from?.removeEventListener?.(type, onPerson);
    },
  };
}

// The invoices of one PO in VDoc's list, with their payment: the PO window's block, and the chip by each invoice of its
// receipts (`chipOf(number)`, null until the list is there). `onChange` redraws what uses the chips.
export function poPaymentsBlock(ctx, order, { onChange = () => {} } = {}) {
  const po = String(order.number);
  const body = h('div', { class: 'pay-body' });
  const el = h('div', { class: 'review-block pay-block', 'data-testid': 'po-payments' }, h('h4', null, t('pay.title')), body);
  let disposed = false;
  // The companies each PO number is used in, of every PO PO Boost knows: VDoc's list may not say whose an invoice is.
  let companies = null;
  const numbered = () => (payments.state.rows || []).filter((r) => r.po === po);
  const match = (r) => invoiceMatch(r, order.company, companies);
  const mine = () => numbered().filter((r) => match(r) !== 'no');
  const changed = () => {
    if (disposed) return;
    draw();
    onChange();
  };
  const payments = createPayments(ctx, changed);

  function draw() {
    const { rows, status } = payments.state;
    const list = companies ? mine() : [];
    const today = todayIso();
    let content = null;
    if (companies && rows && !list.length && status !== 'reading') {
      content = h('p', { class: 'muted', 'data-testid': 'pay-none' }, t(numbered().length ? 'pay.none.otherCompany' : 'pay.none'));
    } else if (list.length) {
      content = h('div', { class: 'table-scroll' }, h('table', { class: 'table compact' },
        h('thead', null, h('tr', null, h('th', null, t('pay.col.invoice')), h('th', { class: 'num' }, t('pay.col.amount')), h('th', null, t('pay.col.state')))),
        h('tbody', null, ...[...list].sort((a, b) => (a.due || '').localeCompare(b.due || '')).map((r) => h('tr', { 'data-testid': 'pay-row' },
          h('td', null, invoiceLink(ctx, r)),
          h('td', { class: 'num' }, amountText(r.amount, r.currency), repeatedNote(r)),
          h('td', null, stateChip(invoiceState(r, today))))))));
    }
    const unsure = list.some((r) => match(r) === 'unsure');
    body.replaceChildren(...[
      unsure ? h('div', { class: 'banner warn', 'data-testid': 'pay-uncertain' }, icon('alert'), h('div', { class: 'grow' }, t('pay.uncertain'))) : null,
      content, paymentsStatus(ctx, payments),
    ].filter(Boolean));
  }

  draw();
  payments.load();
  store.get(store.KEYS.ledger, null).catch(() => null).then((ledger) => {
    const listed = [order, ...(ctx.service?.orders || []), ...(ctx.service?.closedOrders?.orders || [])];
    companies = companiesByPo([...Object.keys(ledgerOf(ledger)), ...listed.map(orderKey)]);
    changed();
  });
  return {
    el,
    chipOf(invoiceNumber) {
      const { rows, status } = payments.state;
      if (!rows || !companies) return null;
      const key = String(invoiceNumber || '').trim().toLocaleLowerCase();
      const found = mine().filter((r) => r.number.trim().toLocaleLowerCase() === key);
      if (!key || !found.length) return h('div', { class: 'sub', 'data-testid': 'pay-not-listed' }, t('pay.notListed'));
      const today = todayIso();
      const states = new Map(found.map((r) => [stateText(invoiceState(r, today)), invoiceState(r, today)]));
      // Not read now: each chip says when it was.
      const readAt = status === 'ok' ? null : Math.min(...found.map((r) => r.readAt || 0));
      return h('div', { class: 'pay-chips' }, ...[...states.values()].map(stateChip),
        readAt ? h('span', { class: 'sub', 'data-testid': 'pay-as-of' }, t('pay.asOf', { date: todayIso(new Date(readAt)) })) : null,
        found.some((r) => match(r) === 'unsure') ? h('span', { class: 'sub', 'data-testid': 'pay-uncertain-chip' }, t('pay.uncertain.short')) : null);
    },
    dispose() {
      disposed = true;
      payments.stop();
    },
  };
}

// The line under the invoices: reading, signed out (with the way in), failed (with a retry), or what is covered.
export function paymentsStatus(ctx, payments) {
  const state = payments.state;
  const has = state.rows != null;
  if (state.status === 'reading') {
    return h('div', { class: 'pay-status muted', role: 'status', 'data-testid': 'pay-reading' }, h('span', { class: 'spinner sm' }),
      has ? t('pay.updating', { at: stamp(state.readAt) }) : t('pay.reading'));
  }
  if (state.status === 'ok') {
    const covered = h('div', { class: 'pay-status muted', 'data-testid': 'pay-coverage' }, h('span', null, coverageText(state)),
      h('button', { type: 'button', class: 'btn ghost sm no-print', 'data-testid': 'pay-refresh', onclick: busyClick(() => payments.load({ force: true })) },
        icon('refresh', { size: 14 }), t('pay.readAgain')));
    if (!state.partial) return covered;
    return h('div', null, h('div', { class: 'banner warn', role: 'status', 'data-testid': 'pay-partial' }, icon('alert'),
      h('div', { class: 'grow' }, t('pay.partial', state.partial))), covered);
  }
  const signedOut = state.status === 'signed_out';
  const why = signedOut ? t('vd.signedOutShort') : errorText(state);
  return h('div', { class: `banner ${signedOut ? 'info' : 'warn'} pay-banner`, role: 'status', 'data-testid': signedOut ? 'pay-signed-out' : 'pay-failed' },
    icon(signedOut ? 'lock' : 'alert'),
    h('div', { class: 'grow' }, why, has ? ` ${t('pay.savedCopy', { coverage: coverageText(state) })}` : ''),
    signedOut
      ? h('button', { type: 'button', class: 'btn primary sm no-print', 'data-testid': 'pay-connect', onclick: busyClick(() => payments.connect()) },
        icon('login', { size: 14 }), t('vd.connect'))
      : h('button', { type: 'button', class: 'btn sm no-print', 'data-testid': 'pay-retry', onclick: busyClick(() => payments.load({ force: true })) },
        icon('refresh', { size: 14 }), t('pay.retry')));
}
