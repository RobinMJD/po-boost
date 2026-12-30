// Invoices (1.98), from Purchase orders: the invoices to check and the payment delays by supplier, from VDoc's invoice
// table read once (ui/payments.js). Each tab only while its option is on (Settings & help).
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber, todayIso } from '../lib/format.js';
import { hrefOf, optInOn } from '../lib/features.js';
import { DUE_SOON_DAYS, invoiceState, invoicesToCheck, supplierDelays, totalsByCurrency } from '../lib/vdoc/payments.js';
import { companyCode } from '../lib/vdoc/service.js';
import { h, icon, keepFocus } from '../ui/dom.js';
import { createSorter } from '../ui/sort.js';
import { recall, remember } from '../lib/prefs-memory.js';
import { amountText, createPayments, invoiceLink, paymentsReady, paymentsStatus, repeatedNote, stateChip } from '../ui/payments.js';
import { cleanFilters, filterFields, filterTest } from '../lib/po-filters.js';
import { advancedChips, fieldReader, filterEnv, openAdvancedFilters } from '../ui/advanced-filters.js';

const TABS = Object.freeze([['check', 'payToCheck', 'alert'], ['delays', 'payDelays', 'clock']]);

// With the invoice's company when VDoc gives it: a PO number may be used in several.
const poLink = ({ po, entity }) => (po ? h('a', { href: hrefOf('orders', { stage: 'all', po, company: companyCode(entity) }), 'data-testid': 'inv-po' }, po) : h('span', { class: 'muted' }, '—'));

const delayText = (days) => {
  const n = displayNumber(Math.abs(days), getLanguage(), 1);
  return days === 0 ? t('pay.delay.onDay') : t(days > 0 ? 'pay.delay.late' : 'pay.delay.early', { n });
};

export function renderInvoices(ctx, root) {
  const tabs = TABS.filter(([, option]) => optInOn(ctx.settings, option)).map(([id]) => id);
  const asked = ctx.routeParams?.get('tab') || recall('invoices.tab', 'check');
  let tab = tabs.includes(asked) ? asked : tabs[0];
  const ready = paymentsReady(ctx);
  const payments = ready ? createPayments(ctx, () => render(), { unnamed: true }) : null;
  const page = h('div', { class: 'invoices', 'data-testid': 'invoices' });
  root.append(page);
  const render = () => keepFocus(page, draw);
  const sorter = createSorter('invoices.delays', {
    supplier: { type: 'text', value: (s) => s.supplier }, count: { type: 'number', value: (s) => s.count },
    late: { type: 'number', value: (s) => s.late }, average: { type: 'number', value: (s) => s.average },
  }, render);

  let filters = cleanFilters(recall('invoices.filters', []));
  const allRows = () => payments?.state.rows || [];
  // The company is filtered on only when VDoc's list gives it.
  const offered = () => filterFields('invoices').filter((f) => f !== 'inv:entity' || allRows().some((r) => r.entity));
  const shownBy = (list) => {
    const test = filterTest(list, 'invoices', fieldReader(ctx), filterEnv(ctx));
    return test ? allRows().filter(test) : allRows();
  };
  const setFilters = (next) => {
    filters = next;
    remember('invoices.filters', next);
    render();
  };
  const editFilters = (field = null) => openAdvancedFilters(ctx, {
    stage: 'invoices', filters, field, offered: offered(), rowsFor: shownBy, onApply: setFilters,
  });
  const filterCount = h('span', { class: 'n' });
  const filterBtn = h('button', { type: 'button', class: 'btn af-btn', 'data-testid': 'inv-advanced', 'aria-haspopup': 'dialog', onclick: () => editFilters() },
    icon('filter', { size: 16 }), h('span', { class: 'lb' }, t('af.title')), filterCount);
  const chipRow = h('div', { class: 'af-chips', role: 'group', 'aria-label': t('af.title'), 'data-testid': 'af-chips' });
  function drawFilters() {
    const n = filters.length;
    filterBtn.classList.toggle('on', n > 0);
    filterBtn.title = n ? tn('af.tipOn', n) : t('inv.af.tip');
    filterCount.textContent = n ? String(n) : '';
    filterCount.hidden = !n;
    chipRow.hidden = !n;
    chipRow.replaceChildren(...(n ? advancedChips(ctx, {
      filters, stage: 'invoices', onEdit: editFilters,
      onRemove: (field) => { setFilters(filters.filter((f) => f.field !== field)); filterBtn.focus(); },
      onClear: () => { setFilters([]); filterBtn.focus(); },
    }) : []));
  }

  const head = () => h('div', { class: 'page-head' },
    h('div', null, h('h1', null, t('pay.page.title')), h('p', null, t('pay.page.subtitle'))),
    h('div', { class: 'head-actions no-print' },
      allRows().length ? filterBtn : null,
      h('a', { class: 'btn', href: hrefOf('orders'), 'data-testid': 'inv-back' }, icon('list', { size: 16 }), t('nav.orders'))));

  function setTab(id, { focus = false } = {}) {
    if (tab !== id) {
      tab = id;
      remember('invoices.tab', id);
      history.replaceState(null, '', hrefOf('invoices', { tab: id }));
      render();
    }
    if (focus) page.querySelector(`#inv-tab-${id}`)?.focus();
  }

  const tabBar = () => (tabs.length < 2 ? null : h('div', {
    class: 'tabs no-print', role: 'tablist', 'aria-label': t('pay.page.title'),
    onkeydown: (e) => {
      const at = tabs.indexOf(tab);
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next == null) return;
      e.preventDefault();
      setTab(tabs[(next + tabs.length) % tabs.length], { focus: true });
    },
  }, ...TABS.filter(([id]) => tabs.includes(id)).map(([id, , glyph]) => h('button', {
    type: 'button', role: 'tab', id: `inv-tab-${id}`, 'aria-selected': String(tab === id), 'aria-controls': 'inv-panel', tabindex: tab === id ? '0' : '-1',
    'data-testid': `inv-tab-${id}`, onclick: () => setTab(id),
  }, icon(glyph, { size: 14 }), t(`pay.tab.${id}`)))));

  function draw() {
    if (!ready) {
      page.replaceChildren(head(), h('div', { class: 'banner warn', 'data-testid': 'inv-not-set-up' }, icon('alert'), h('div', { class: 'grow' }, t('vw.paymentsNeed'))));
      return;
    }
    const { rows } = payments.state;
    drawFilters();
    const shown = rows ? shownBy(filters) : null;
    const hidden = rows ? rows.length - shown.length : 0;
    const body = !rows ? [] : tab === 'delays' ? delaysPanel(shown) : checkPanel(shown);
    page.replaceChildren(head(), ...[tabBar(), paymentsStatus(ctx, payments), rows ? chipRow : null,
      hidden ? h('p', { class: 'help', 'data-testid': 'inv-hidden', 'data-count': String(hidden) }, tn('inv.af.hidden', hidden)) : null].filter(Boolean),
    h('div', { id: 'inv-panel', role: tabs.length > 1 ? 'tabpanel' : null, 'aria-labelledby': tabs.length > 1 ? `inv-tab-${tab}` : null, 'data-testid': `inv-panel-${tab}` }, ...body));
  }

  function checkPanel(rows) {
    const found = invoicesToCheck(rows, todayIso());
    const companies = rows.some((r) => r.entity);
    const totals = (id, list) => {
      const sums = totalsByCurrency(list.map((x) => x.row));
      const unread = sums.reduce((n, s) => n + s.noAmount, 0);
      return h('span', { class: 'inv-totals', 'data-testid': `inv-${id}-total` },
        ...sums.filter((s) => s.count > s.noAmount).map((s) => h('b', null, amountText(s.amount, s.currency))),
        unread ? h('span', { class: 'sub', 'data-testid': `inv-${id}-no-amount` }, tn('pay.noAmount', unread)) : null);
    };
    const card = (id, list, title) => h('div', { class: 'card inv-card', 'data-testid': `inv-${id}`, 'data-count': String(list.length) },
      h('div', { class: 'card-head' }, h('h2', null, title, ' ', h('span', { class: 'count' }, String(list.length))),
        list.length ? totals(id, list) : null),
      list.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table compact' },
        h('thead', null, h('tr', null, h('th', null, t('pay.col.invoice')), h('th', null, t('f.supplier')), h('th', null, t('pay.col.po')),
          companies ? h('th', null, t('inv.f.entity')) : null,
          h('th', { class: 'num' }, t('pay.col.amount')), h('th', null, t('pay.col.state')))),
        h('tbody', null, ...list.map(({ row, state }) => h('tr', { 'data-testid': 'inv-row' },
          h('td', { class: 'nowrap' }, invoiceLink(ctx, row)), h('td', null, row.supplier || '—'), h('td', null, poLink(row)),
          companies ? h('td', { 'data-testid': 'inv-entity' }, row.entity || '—') : null,
          h('td', { class: 'num' }, amountText(row.amount, row.currency), repeatedNote(row)), h('td', null, stateChip(state))))))) : h('div', { class: 'muted inv-none' }, t('pay.none.list')));
    // Those without a PO: also shown paid ones, their state saying so.
    return [
      card('overdue', found.overdue, t('pay.overdue')),
      card('due-soon', found.dueSoon, t('pay.dueSoon', { n: DUE_SOON_DAYS })),
      card('no-po', found.noPo, t('pay.noPo')),
      found.unknown.length ? h('p', { class: 'help', 'data-testid': 'inv-unknown', 'data-count': String(found.unknown.length) }, tn('pay.check.unknown', found.unknown.length)) : null,
    ].filter(Boolean);
  }

  function delaysPanel(rows) {
    const { suppliers, count, left } = supplierDelays(rows, todayIso());
    const table = suppliers.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table compact', 'data-testid': 'inv-delays' },
      h('thead', null, h('tr', null, sorter.th('supplier', t('f.supplier')), sorter.th('count', t('pay.col.count'), { class: 'num' }),
        sorter.th('late', t('pay.col.late'), { class: 'num' }), sorter.th('average', t('pay.col.average'), { class: 'num' }))),
      h('tbody', null, ...sorter.apply(suppliers).map((s) => h('tr', { 'data-testid': 'inv-delay', 'data-supplier': s.supplier },
        h('td', null, s.supplier || '—'), h('td', { class: 'num' }, String(s.count)), h('td', { class: 'num' }, String(s.late)),
        h('td', { class: 'num' }, delayText(s.average))))))) : h('div', { class: 'muted inv-none' }, t('pay.delay.none'));
    return [h('div', { class: 'card inv-card' }, table),
      h('p', { class: 'help', 'data-testid': 'inv-delays-basis' }, t('pay.delay.basis', { count, left }))];
  }

  // Signed in meanwhile (in VDoc's tab): read now.
  const onVdoc = () => {
    if (payments?.state.status === 'signed_out' && ctx.vdoc.state.status === 'ok') payments.load({ force: true });
  };
  ctx.vdoc?.addEventListener('change', onVdoc);
  render();
  payments?.load();
  return {
    destroy() {
      payments?.stop();
      ctx.vdoc?.removeEventListener('change', onVdoc);
    },
  };
}
