// The data chip (1.66, lib/freshness.js): in the top bar, beside the connection pill, how old what PO Boost shows is (the
// oldest last read of Talentia's lists, its full list and VDoc), or that one is being read (a small turning icon only:
// one loading animation at a time). Clicked, a panel lists each source, when it was last read, and a Refresh of its own;
// Escape or a click elsewhere closes it. Nothing is read here unless asked. In the demo too (its reads are the demo's).
//   Talentia's lists   the POs being entered and the approved ones still to receive (service.refreshOrders)
//   its full list      with the POs received in full and closed (service.closedOrders, ui/full-list.js readFullList); not
//                      read in this page yet: when this browser last kept it (the ledger)
//   VDoc               the approvals, when used (ctx.vdoc.refresh)
import { h, icon, keepFocus } from './dom.js';
import { toast, dataWait } from './components.js';
import { readErrorText } from './connect-note.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { dateFormat, localeOf, todayIso } from '../lib/format.js';
import * as store from '../lib/store.js';
import { fullListAt } from '../lib/ledger.js';
import { readFullList, fullListFailedAt } from './full-list.js';
import { ageOf, freshnessOf } from '../lib/freshness.js';
import { VDOC_FAILED } from '../lib/vdoc/settings.js';
import { currentReads, partialText } from './list-reads.js';
import { partialOf } from '../lib/list-reads.js';

export function createFreshness(ctx) {
  const service = ctx.service;
  // When Talentia's lists were last read in full (both of them), and whether a read of them is under way.
  let listsAt = 0;
  let listsReading = false;
  // VDoc's last read that answered.
  let vdocAt = ctx.vdoc?.state?.status === 'ok' ? ctx.vdoc.state.at || 0 : 0;
  // The full list as this browser last kept it ({ company, at }), read when the panel opens.
  let kept = null;
  const busy = new Set();
  let open = false;
  let focused = false;

  const chip = h('button', { type: 'button', class: 'df-chip', 'data-testid': 'data-chip', 'aria-expanded': 'false', 'aria-controls': 'data-pop' });
  const pop = h('div', { class: 'df-pop', id: 'data-pop', role: 'group', 'aria-labelledby': 'data-pop-title', 'data-testid': 'data-pop', hidden: true });
  const el = h('div', { class: 'df', hidden: true }, chip, pop);

  const connected = () => service.state.status === 'connected';
  function sources() {
    const known = service.closedOrders && service.closedOrders.company === service.scope ? service.closedOrders : null;
    const status = ctx.vdoc?.state?.status;
    return [
      {
        id: 'lists', on: true, at: listsAt || null, can: connected(),
        reading: service.state.status === 'connecting' || listsReading || (connected() && !!service.receptionLoading), failed: connected() && service.receptionListOk === false,
      },
      {
        id: 'full', on: typeof service.loadClosedOrders === 'function' && service.state.receptions !== false, at: known?.at || null, can: connected(),
        kept: !known && kept?.company === service.scope ? kept.at : null, reading: !!service.closedLoading || (connected() && !!service.closedPending), failed: !!fullListFailedAt(service),
      },
      { id: 'vdoc', on: !!ctx.vdoc?.enabled, at: vdocAt || null, can: true, reading: status === 'loading', failed: VDOC_FAILED.includes(status) },
    ];
  }

  const lang = () => getLanguage();
  // "14:05" today, else "8 Dec, 23:58".
  const timeText = (at) => dateFormat(localeOf(lang()), todayIso(new Date(at)) === todayIso()
    ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
  function ageText(at, key = 'df.age') {
    const a = ageOf(at);
    if (!a) return '';
    return a.unit === 'now' ? t(`${key}.now`) : tn(`${key}.${a.unit}`, a.n);
  }

  // The lists read in part (1.79): said on the chip (amber, its tooltip) and in the panel, by list.
  const partialNow = () => partialOf(currentReads(ctx));
  function drawChip() {
    const f = freshnessOf(sources());
    const partial = partialNow();
    el.hidden = !f.shown && !open && !partial.length;
    chip.dataset.state = f.reading ? 'reading' : 'read';
    chip.dataset.partial = partial.length ? 'true' : 'false';
    chip.dataset.at = f.at ? String(f.at) : '';
    chip.title = partial.length ? `${t('df.tip')}\n${t('df.partialTip')}\n${partial.map(partialText).join('\n')}` : t('df.tip');
    // Named whatever it shows (hidden before any read too): what it is and how old the data is.
    chip.setAttribute('aria-label', t('df.label', { state: f.reading ? t('df.reading') : f.at ? ageText(f.at) : t('df.never') }));
    chip.replaceChildren(...(f.reading
      ? [dataWait(t('df.reading'), { testId: 'data-chip-wait' }), h('span', null, t('df.reading'))]
      : [icon('clock', { size: 14 }), h('span', { 'data-testid': 'data-chip-age' }, ageText(f.at))]));
  }

  function drawPop() {
    const rows = sources().filter((s) => s.on).map((s) => {
      const working = s.reading || busy.has(s.id);
      const at = s.at || s.kept;
      const when = working ? [dataWait(t('df.reading'), { testId: 'data-src-wait' }), ' ', t('df.reading')]
        : at ? [t(s.at ? 'df.at' : 'df.kept', { time: timeText(at) }), h('span', { class: 'sub' }, ` · ${ageText(at, 'df.ago')}`)] : [t('df.never')];
      return h('li', {
        class: 'df-row', 'data-testid': `data-src-${s.id}`, 'data-state': working ? 'reading' : s.failed ? 'failed' : at ? 'read' : 'none', 'data-at': s.at ? String(s.at) : '',
      },
      h('div', { class: 'df-what' }, h('b', null, t(`df.${s.id}`)), h('span', { class: 'sub' }, t(`df.${s.id}Help`))),
      h('div', { class: 'df-when', 'data-testid': `data-when-${s.id}` }, ...when),
      !working && s.failed ? h('div', { class: 'df-note', 'data-testid': `data-failed-${s.id}` }, icon('alert', { size: 12 }), t(`df.failed.${s.id}`)) : null,
      ...(working ? [] : partialNow().filter((p) => p.full === (s.id === 'full') && s.id !== 'vdoc')
        .map((p) => h('div', { class: 'df-note warn', 'data-testid': `data-partial-${s.id}` }, icon('alert', { size: 12 }), partialText(p)))),
      // Never disabled: the focus stays on it while it reads.
      h('button', {
        type: 'button', class: 'btn sm', 'data-testid': `data-refresh-${s.id}`, 'aria-label': t('df.refreshOf', { what: t(`df.${s.id}`) }),
        'aria-disabled': working || !s.can ? 'true' : null, 'aria-busy': working ? 'true' : null, title: s.can ? t('df.refreshTip') : t('df.signIn'),
        onclick: () => refresh(s.id),
      }, icon('refresh', { size: 13 }), t('df.refresh')));
    });
    pop.replaceChildren(h('h2', { id: 'data-pop-title' }, t('df.title')), h('ul', null, ...rows), h('p', { class: 'help' }, t('df.help')));
  }

  function draw() {
    drawChip();
    if (open) keepFocus(pop, drawPop);
  }

  async function refresh(id) {
    const s = sources().find((x) => x.id === id);
    if (!s || !s.can || s.reading || busy.has(id)) return;
    busy.add(id);
    draw();
    try {
      if (id === 'lists') await service.refreshOrders();
      else if (id === 'full') await readFullList(ctx, { force: true });
      else await ctx.vdoc.refresh({ force: true });
    } catch (err) {
      toast(readErrorText(err), 'bad', 6000);
    } finally {
      busy.delete(id);
      draw();
    }
  }

  // The full list as this browser kept it, when this page has not read it yet.
  function readKept() {
    const company = service.scope;
    if (!company || (service.closedOrders && service.closedOrders.company === company)) return;
    store.get(store.KEYS.ledger, null).then((v) => {
      kept = { company, at: fullListAt(v, company) };
      draw();
    }, () => {});
  }

  const outside = (e) => { if (!el.contains(e.target)) close(); };
  function show() {
    open = true;
    chip.setAttribute('aria-expanded', 'true');
    pop.hidden = false;
    drawPop();
    readKept();
    document.addEventListener('pointerdown', outside, true);
  }
  function close({ focus = false } = {}) {
    if (!open) return;
    open = false;
    chip.setAttribute('aria-expanded', 'false');
    pop.hidden = true;
    document.removeEventListener('pointerdown', outside, true);
    if (focus) chip.focus();
    drawChip();
  }
  chip.addEventListener('click', () => (open ? close() : show()));
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open) return;
    e.preventDefault();
    e.stopPropagation();
    close({ focus: true });
  });
  el.addEventListener('focusin', () => { focused = true; });
  el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) focused = false; });

  service.addEventListener('orders', () => {
    if (!service.receptionLoading) listsAt = service.ordersAt || 0;
    draw();
  });
  service.addEventListener('progress', (e) => {
    if (e.detail?.task !== 'orders') return;
    listsReading = e.detail.step !== 'end';
    draw();
  });
  for (const type of ['state', 'closed', 'closed-loading', 'list-reads']) service.addEventListener(type, draw);
  ctx.vdoc?.addEventListener('change', () => {
    if (ctx.vdoc.state.status === 'ok') vdocAt = ctx.vdoc.state.at || Date.now();
    draw();
  });
  setInterval(draw, 30e3);
  draw();

  return {
    el,
    // Placed in the top bar as it is drawn (app.js renderTopbar), before `before`, in the language shown; the focus it had
    // comes back with it.
    mount(parent, before = null) {
      const had = focused && !el.contains(document.activeElement);
      draw();
      parent.insertBefore(el, before);
      if (had && el.isConnected && (document.activeElement === document.body || !document.activeElement)) chip.focus({ preventScroll: true });
    },
  };
}
