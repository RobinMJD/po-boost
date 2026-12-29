// A PO's linked POs on its page (1.70, lib/po-links.js, lib/talentia/links.js): the POs before it (renewed, replaced,
// split) and after it, several levels each way, each with what PO Boost knows of it and how the link stands (written on
// both POs, waiting in this browser, said by one PO only); **Link a PO** (as its previous or next one) and **Remove
// link** (from both POs' texts, once confirmed).
import { h, icon } from './dom.js';
import { openModal, confirmDialog, toast, busyClick } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDate } from '../lib/format.js';
import * as store from '../lib/store.js';
import { ledgerOf } from '../lib/ledger.js';
import { closedStateOf, closedParams } from '../lib/stages.js';
import { chainOf, linkState, refOf, refKey, MAX_LINKS } from '../lib/po-links.js';
import { poKey } from '../lib/po-key.js';
import { askByHand } from './text-by-hand.js';

// What PO Boost knows of a PO: Talentia's lists now, else the ledger (what they said once), else nothing but its number.
function infoOf(ctx, ref, ledger) {
  const o = ctx.links?.listed(ref);
  if (o) {
    return { number: ref.number, company: ref.company, description: o.description, supplier: o.supplierName || o.supplierCode, status: o.statusLabel || '', date: o.date?.slice(0, 10) || '',
      amount: o.amount, received: o.received, live: true };
  }
  const e = ledger?.[poKey(ref.company, ref.number)];
  if (e) {
    return { number: ref.number, company: ref.company, description: e.description, supplier: e.supplierName || e.supplierCode, status: t(`lk.closed.${closedStateOf(e)}`, closedParams(e)),
      date: e.date || '', amount: e.amount, received: e.received, live: false };
  }
  return { number: ref.number, company: ref.company, description: '', supplier: '', status: '', date: '', amount: null, received: null, live: false, unknown: true };
}

// How a link stands, as a chip.
function stateChip(e, here) {
  const s = linkState(e);
  const text = s.state === 'both' ? t('lk.state.both') : s.state === 'pending' ? t('lk.state.pending')
    : s.state === 'oneSided' ? t(e.read[refKey(s.other) === refKey(e.from) ? 'from' : 'to'] ? 'lk.state.oneSided' : 'lk.state.oneSidedUnread', { po: s.by.number, other: s.other.number })
      : t('lk.state.unverified', { po: s.by.number });
  const tone = s.state === 'both' ? 'ok' : s.state === 'pending' ? 'wait' : 'warn';
  return h('span', { class: `chip lk-state ${tone}`, 'data-testid': 'lk-state', 'data-state': s.state, title: here ? null : t('lk.state.tip') },
    icon(s.state === 'both' ? 'shield' : s.state === 'pending' ? 'clock' : 'alert', { size: 12 }), h('span', null, text));
}

// `order`: the PO of the page (in Talentia's lists, or a send with its number). { el, dispose }; `onCount(n)` its direct
// links' count.
export function linksPanel(ctx, order, { onCount = null, onOpen = null } = {}) {
  const lang = getLanguage();
  const me = refOf({ company: order.company || ctx.service.company, number: order.number });
  const el = h('section', { class: 'lk-panel', 'data-testid': 'po-links' });
  let ledger = null;
  let disposed = false;
  let checked = false;

  const money = (n) => (n == null ? '—' : displayMoney(n, lang));
  function row(item, side) {
    const info = infoOf(ctx, item.ref, ledger);
    const direct = item.depth === 1;
    const open = info.unknown ? null : h('button', {
      type: 'button', class: 'link-btn lk-po', 'data-testid': 'lk-open', 'data-po': info.number, onclick: () => onOpen?.(item.ref),
    }, t('tl.poNumber', { po: info.number }));
    const remove = direct ? h('button', {
      type: 'button', class: 'btn sm ghost danger', 'data-testid': 'lk-remove', 'aria-label': t('lk.removeLabel', { po: info.number }),
      onclick: busyClick(() => removeLink(item, side)),
    }, icon('x', { size: 14 }), t('lk.remove')) : null;
    return h('li', { class: 'lk-item', 'data-testid': 'lk-item', 'data-po': info.number, 'data-side': side, 'data-depth': String(item.depth), style: { marginLeft: `${(item.depth - 1) * 22}px` } },
      h('div', { class: 'lk-line' },
        h('span', { class: 'lk-arrow', 'aria-hidden': 'true' }, side === 'previous' ? '↑' : '↓'),
        open || h('b', null, t('tl.poNumber', { po: info.number })),
        info.company !== me.company ? h('span', { class: 'muted' }, ` (${info.company})`) : null,
        h('span', { class: 'lk-desc' }, info.description || (info.unknown ? t('lk.unknown') : '')),
        stateChip(item.edge, direct), remove),
      info.unknown ? null : h('div', { class: 'lk-sub muted' }, [info.supplier, info.status, info.date ? displayDate(info.date, lang) : '',
        info.amount != null ? t('lk.amounts', { ordered: money(info.amount), received: money(info.received) }) : ''].filter(Boolean).join(' · ')),
      direct ? null : h('div', { class: 'lk-sub muted' }, t('lk.via', { po: item.via.number })));
  }

  function render() {
    if (disposed) return;
    const chain = chainOf(me, ctx.links.graph);
    const direct = chain.previous.filter((x) => x.depth === 1).length + chain.next.filter((x) => x.depth === 1).length;
    onCount?.(direct || null);
    const waiting = ctx.links.waiting(me);
    const section = (side) => {
      const list = chain[side];
      return h('div', { class: 'lk-side', 'data-testid': `lk-${side}` },
        h('h5', null, t(`lk.${side}`)),
        list.length ? h('ul', { class: 'lk-list' }, ...list.map((x) => row(x, side))) : h('p', { class: 'muted', 'data-testid': `lk-${side}-none` }, t(`lk.${side}None`)));
    };
    el.replaceChildren(...[
      h('div', { class: 'lk-head' }, h('p', { class: 'help' }, t('lk.text')),
        h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'lk-add', onclick: () => linkDialog(ctx, me, { onDone: render }) }, icon('plus', { size: 14 }), t('lk.add'))),
      waiting ? waitingBanner(waiting) : null,
      section('previous'), section('next'),
    ].filter(Boolean));
  }

  function waitingBanner(w) {
    // Another user's change waits for them: nothing to send or replace here.
    const other = ctx.links.waitingFor(me);
    if (other) {
      return h('div', { class: 'banner info', 'data-testid': 'lk-waiting', 'data-state': 'other' }, icon('clock'),
        h('div', { class: 'grow' }, t('lk.waitingOther', { po: me.number, name: other.name || other.login })));
    }
    const state = w.error === 'byHand' ? 'byHand' : w.unknownAt ? 'unknown' : w.refusedAt ? 'refused' : '';
    const text = { byHand: 'lk.waitingByHand', unknown: 'lk.waitingUnknown', refused: 'lk.waitingRefused' }[state] || 'lk.waiting';
    const asks = ['byHand', 'unknown'].includes(state);
    return h('div', { class: `banner ${asks ? 'warn' : 'info'}`, 'data-testid': 'lk-waiting', 'data-state': state || 'waiting' }, icon(asks ? 'alert' : 'clock'),
      h('div', { class: 'grow' }, t(text, { po: me.number }), w.error && !asks ? h('div', { class: 'muted' }, t(`lk.why.${['notesNone', 'partial'].includes(w.error) ? w.error : 'other'}`)) : null),
      asks ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'lk-write-now', onclick: busyClick(writeNow) }, t(state === 'byHand' ? 'lk.replace' : 'lk.sendAgain')) : null);
  }
  // Its text read again, then written because the user asked: again after a lost answer, or in place of one changed by hand.
  async function writeNow() {
    try {
      let out = await ctx.links.writeNow(me);
      for (let hand; out === 'waiting' && (hand = ctx.links.byHand(me));) {
        if (!(await askByHand({ po: me.number, lines: hand.lines })) || disposed) return;
        out = await ctx.links.writeNow(me, { accept: hand.text });
      }
      if (['written', 'unchanged'].includes(out)) toast(t('lk.writtenToast', { po: me.number }));
      else toast(t(out === 'unknown' ? 'lk.waitingUnknown' : out === 'refused' ? 'lk.waitingRefused' : 'lk.why.other', { po: me.number }), 'bad', 9000);
    } catch (err) {
      toast(errorText(err), 'bad', 9000);
    }
  }

  async function removeLink(item, side) {
    const [from, to] = side === 'previous' ? [item.ref, me] : [me, item.ref];
    const ok = await confirmDialog({ title: t('lk.removeTitle'), text: t('lk.removeText', { from: from.number, to: to.number }), confirmLabel: t('lk.remove'), danger: true });
    if (!ok || disposed) return;
    try {
      await ctx.links.unlink(from, to);
      toast(t('lk.removed', { from: from.number, to: to.number }));
    } catch (err) {
      toast(errorText(err), 'bad', 7000);
    }
  }

  const onChange = () => render();
  ctx.linkEvents?.addEventListener('change', onChange);
  store.get(store.KEYS.ledger, null).then((v) => { ledger = ledgerOf(v); render(); }, () => {});
  render();
  return {
    el,
    // Shown: what waits for this PO written if it can be, and the POs linked to it read when not read lately (whether they
    // say the link too), one at a time.
    async shown() {
      if (checked || disposed) return;
      checked = true;
      await ctx.links.flush([me]).catch(() => {});
      const chain = chainOf(me, ctx.links.graph);
      const near = [...chain.previous, ...chain.next].filter((x) => x.depth === 1).map((x) => x.ref);
      await ctx.links.check(near).catch(() => {});
      await ctx.links.flush(near).catch(() => {});
    },
    // Refreshed (1.83, the page's Refresh): the same, the POs linked to it read again however lately they were.
    async refresh() {
      if (disposed) return;
      checked = true;
      await ctx.links.flush([me]).catch(() => {});
      const chain = chainOf(me, ctx.links.graph);
      const near = [...chain.previous, ...chain.next].filter((x) => x.depth === 1).map((x) => x.ref);
      await ctx.links.check(near, { force: true }).catch(() => {});
      await ctx.links.flush(near).catch(() => {});
    },
    dispose() {
      disposed = true;
      ctx.linkEvents?.removeEventListener('change', onChange);
    },
  };
}

// The POs Talentia's lists hold now and the ledger's, matching `q` (its number, or words of its description).
function candidates(ctx, q, ledger, me) {
  const words = q.trim().toLowerCase();
  if (!words) return [];
  const seen = new Set([refKey(me)]);
  const out = [];
  const add = (company, number, description, supplier) => {
    const ref = refOf({ company, number });
    if (!ref || seen.has(refKey(ref))) return;
    if (!`${number} ${description} ${supplier}`.toLowerCase().includes(words)) return;
    seen.add(refKey(ref));
    out.push({ ref, description, supplier });
  };
  const svc = ctx.service;
  for (const o of [...(svc.orders || []), ...(svc.closedOrders?.orders || [])]) add(o.company || svc.company, o.number, o.description || '', o.supplierName || '');
  for (const e of Object.values(ledger || {})) add(e.company, e.number, e.description || '', e.supplierName || '');
  return out.sort((a, b) => Number(b.ref.number) - Number(a.ref.number)).slice(0, 8);
}

// Link a PO to `me`: as its previous one, or its next one; picked among those PO Boost knows, or typed (its number and
// company).
export function linkDialog(ctx, me, { onDone = null } = {}) {
  let side = 'next';
  let ledger = null;
  const query = h('input', { type: 'search', class: 'input', id: 'lk-q', 'data-testid': 'lk-query', autocomplete: 'off', placeholder: t('lk.queryPh'), oninput: () => draw() });
  const company = h('input', { type: 'text', class: 'input lk-company', id: 'lk-company', 'data-testid': 'lk-company', value: me.company, autocomplete: 'off', 'aria-label': t('lk.company') });
  const results = h('ul', { class: 'lk-results', 'data-testid': 'lk-results' });
  const sideBtn = (value) => h('label', { class: 'pref-check' },
    h('input', { type: 'radio', name: 'lk-side', value, checked: side === value, 'data-testid': `lk-side-${value}`, onchange: () => { side = value; } }),
    h('span', null, t(`lk.as.${value}`, { po: me.number })));
  async function link(ref) {
    const [from, to] = side === 'previous' ? [ref, me] : [me, ref];
    try {
      await ctx.links.link(from, to);
      toast(t('lk.linked', { from: from.number, to: to.number }), 'ok', 6000);
      m.close();
      onDone?.();
    } catch (err) {
      toast(errorText(err), 'bad', 8000);
    }
  }
  function draw() {
    const q = query.value;
    const found = candidates(ctx, q, ledger, me);
    const typed = /^\s*\d{1,12}\s*$/.test(q) && !found.some((x) => x.ref.number === q.trim() && x.ref.company === company.value.trim())
      ? refOf({ company: company.value.trim(), number: q.trim() }) : null;
    results.replaceChildren(...found.map((x) => h('li', null, h('button', {
      type: 'button', class: 'btn sm ghost lk-pick', 'data-testid': 'lk-pick', 'data-po': x.ref.number, onclick: busyClick(() => link(x.ref)),
    }, h('b', null, x.ref.number), x.ref.company !== me.company ? ` (${x.ref.company})` : '', ` · ${x.description}`, x.supplier ? h('span', { class: 'muted' }, ` · ${x.supplier}`) : null))),
    ...(typed ? [h('li', null, h('button', { type: 'button', class: 'btn sm', 'data-testid': 'lk-pick-typed', onclick: busyClick(() => link(typed)) },
      icon('plus', { size: 14 }), t('lk.linkTyped', { po: typed.number, company: typed.company })))] : []));
  }
  const m = openModal({
    title: t('lk.addTitle', { po: me.number }), testId: 'lk-dialog',
    content: h('div', { class: 'stack lk-dialog' },
      h('fieldset', { class: 'xc-use' }, h('legend', { class: 'label' }, t('lk.as')), sideBtn('next'), sideBtn('previous')),
      h('div', { class: 'field' }, h('label', { for: 'lk-q' }, t('lk.query')), query, h('div', { class: 'help' }, t('lk.queryHelp', { max: MAX_LINKS }))),
      h('div', { class: 'field' }, h('label', { for: 'lk-company' }, t('lk.company')), company),
      results),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'lk-cancel', onclick: () => m.close() }, t('g.cancel'))],
  });
  store.get(store.KEYS.ledger, null).then((v) => { ledger = ledgerOf(v); draw(); }, () => {});
  query.focus();
  return m;
}

// A PO's links as the list says them: how many POs before and after it, or null.
export function linksCount(ctx, order) {
  if (!ctx.links || !order?.number) return null;
  const me = refOf({ company: order.company || ctx.service.company, number: order.number });
  if (!me) return null;
  let n = 0;
  for (const e of ctx.links.graph.values()) if (refKey(e.from) === refKey(me) || refKey(e.to) === refKey(me)) n += 1;
  return n || null;
}
export const linkedText = (n) => tn('lk.count', n);
