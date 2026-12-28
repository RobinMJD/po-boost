// Several POs at once (Purchase orders, 1.29): the bar shown once POs are ticked, and what it does to all of them.
// Everything here stays in this browser (favorites, tags, managed by me, receipts not required this month) or copies and
// saves files:
// nothing is written to Talentia, but their owner (1.66, ui/owner.js: a text of each approved PO, once the user confirmed)
// and their attributes (1.97, ui/attributes.js: the same, once reviewed).
// Each change is one save, and can be undone from its message.
import { h, icon } from './dom.js';
import { toast, copyText, attachMenu, menuItem, promptDialog, busyClick } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { isFavorite, setFavorite, isManaged, setManaged, addTag, removeTag, createTag, tagsOfOrder, MARK_LIMITS } from '../lib/marks.js';
import { writeMarks, readMarks } from './marks.js';
import { monthsOfOrder } from '../lib/receipt-months.js';
import { poSummary, poTable } from '../lib/po-text.js';
import { phaseText } from './lifecycle.js';
import { todayIso, dateFormat, localeOf } from '../lib/format.js';
import { receivable } from './receipt.js';
import { openOwnerDialog } from './owner.js';
import { openBudgetLink, linkItemOf } from './budget-link.js';
import { openAttributesDialog } from './attributes.js';
import { attributesOn } from './attributes-state.js';
import { chaseChoices, openChase } from './chase.js';

// Months a receipt can be marked not required for (lib/receipt-months.js), as the ⋮ menu offers it.
const MARKABLE = new Set(['due', 'late', 'notStarted', 'missing']);

// `rows`: the ticked rows ({ o, life, kind }); `marks`: the favorites and tags now (empty when not shown); `managedMarks`:
// the marks as stored, for "Managed by me"; `on(feature)`; `env.exportRows(rows)`: the list's Export for those rows
// (ui/po-export.js; null without Reports); `onClear()`: unticks them all.
export function bulkBar(ctx, rows, { marks, managedMarks = null, on, exportRows = null, onReceive = null, onClear }) {
  const orders = rows.map((r) => r.o).filter((o) => o?.number);
  const n = rows.length;
  const month = todayIso().slice(0, 7);
  const monthName = dateFormat(localeOf(getLanguage()), { month: 'long' }).format(new Date(`${month}-01T00:00:00`));
  const MonthName = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  const btn = (testId, iconName, label, onclick, extra = {}) => h('button', { type: 'button', class: 'btn sm', 'data-testid': testId, onclick: busyClick(onclick), ...extra },
    icon(iconName, { size: 14 }), h('span', { class: 'lbl' }, label));

  // A change saved, then said with a way back.
  const said = (text, undo) => toast(text, 'ok', 8000, undo ? { action: { label: t('bk.undo'), testId: 'bulk-undo', run: undo } } : undefined);

  const parts = [h('span', { class: 'bk-count' }, h('span', { 'data-testid': 'bulk-count' }, icon('checkCircle', { size: 15 }), tn('bk.selected', n)),
    h('button', { type: 'button', class: 'btn sm ghost bk-clear', 'data-testid': 'bulk-clear', 'aria-label': t('bk.clear'), title: t('bk.clear'), onclick: onClear }, icon('x', { size: 14 })))];

  if (on('marks') && orders.length) {
    const allStarred = orders.every((o) => isFavorite(marks, o));
    parts.push(btn('bulk-star', allStarred ? 'star' : 'starFilled', t(allStarred ? 'bk.unstar' : 'bk.star'), async () => {
      const before = new Map(orders.map((o) => [o, isFavorite(marks, o)]));
      const written = await writeMarks((m) => orders.reduce((acc, o) => setFavorite(acc, o, !allStarred), m));
      const missed = orders.filter((o) => isFavorite(written, o) === allStarred).length;
      if (missed) toast(tn('bk.marksFull', missed), 'bad', 8000);
      said(tn(allStarred ? 'bk.unstarred' : 'bk.starred', orders.length - missed),
        () => writeMarks((m) => [...before].reduce((acc, [o, fav]) => setFavorite(acc, o, fav), m)));
    }));
    const tagBtn = btn('bulk-tag', 'tag', t('bk.tag'), () => {});
    tagBtn.append(icon('chevronDown', { size: 12 }));
    parts.push(tagBtn);
    queueMicrotask(() => attachMenu(tagBtn, async (close) => tagItems(close, await readMarks())));
  }

  // Colleagues' POs managed by the user (1.43), or no longer: they count as the user's own, or no longer.
  const theirs = managedMarks ? orders.filter((o) => o.mine === false) : [];
  if (theirs.length) {
    const allManaged = theirs.every((o) => isManaged(managedMarks, o));
    parts.push(btn('bulk-managed', allManaged ? 'userCheck' : 'userPlus', t(allManaged ? 'bk.unmanage' : 'bk.manage', { n: theirs.length }), async () => {
      const before = new Map(theirs.map((o) => [o, isManaged(managedMarks, o)]));
      const written = await writeMarks((m) => theirs.reduce((acc, o) => setManaged(acc, o, !allManaged), m));
      const missed = theirs.filter((o) => isManaged(written, o) === allManaged).length;
      if (missed) toast(tn('bk.managedFull', missed), 'bad', 8000);
      said(tn(allManaged ? 'bk.unmanaged' : 'bk.managed', theirs.length - missed),
        () => writeMarks((m) => [...before].reduce((acc, [o, was]) => setManaged(acc, o, was), m)));
    }, { title: t(allManaged ? 'mg.unmarkTip' : 'mg.markTip') }));
  }

  // This month's receipt not required, or required again (Active).
  const rm = ctx.receiptMonths;
  const markable = rows.filter((r) => r.kind === 'order' && MARKABLE.has(r.life?.month) && !monthsOfOrder(rm, r.o)?.nr?.[month]);
  const marked = rows.filter((r) => r.kind === 'order' && monthsOfOrder(rm, r.o)?.nr?.[month]);
  if (ctx.setNotRequiredMany && markable.length) {
    parts.push(btn('bulk-not-required', 'eyeOff', t('bk.notRequired', { n: markable.length, month: monthName }), async () => {
      const list = markable.map((r) => r.o);
      await ctx.setNotRequiredMany(list, month, true);
      said(tn('bk.markedNotRequired', list.length, { month: MonthName }), () => ctx.setNotRequiredMany(list, month, false));
    }, { title: t('rm.notRequiredTip') }));
  }
  if (ctx.setNotRequiredMany && marked.length) {
    parts.push(btn('bulk-required', 'refresh', t('bk.required', { n: marked.length }), async () => {
      const list = marked.map((r) => r.o);
      await ctx.setNotRequiredMany(list, month, false);
      said(tn('bk.markedRequired', list.length, { month: MonthName }), () => ctx.setNotRequiredMany(list, month, true));
    }));
  }

  // Their receipts, all in one screen (approved POs still to receive).
  const receivableRows = rows.filter((r) => r.kind === 'order' && receivable(r.o));
  if (onReceive && receivableRows.length) {
    parts.push(btn('bulk-receive', 'truck', t('bk.receive', { n: receivableRows.length }), () => onReceive(receivableRows)));
  }

  // Their owners asked to receive them, or their approvers to approve them: one message per person (1.66, ui/chase.js).
  for (const c of chaseChoices(ctx, rows.filter((r) => r.kind === 'order').map((r) => ({ order: r.o, life: r.life })))) {
    parts.push(btn(`bulk-chase-${c.kind}`, 'send', t(`ch.ask.${c.kind}`), () => openChase(ctx, { kind: c.kind, entries: c.entries }), { title: t(`ch.ask.${c.kind}Tip`) }));
  }

  const statusOf = (o) => phaseText(rows.find((r) => r.o === o).life);
  if (orders.length) {
    parts.push(btn('bulk-copy-numbers', 'hash', t('bk.copyNumbers'), () => copyText(orders.map((o) => o.number).join('\n'), tn('bk.copiedNumbers', orders.length))));
    parts.push(btn('bulk-copy-summaries', 'clipboard', t('bk.copySummaries'),
      () => copyText(orders.map((o) => poSummary(o, { status: statusOf(o) })).join('\n\n'), tn('bk.copiedSummaries', orders.length))));
    parts.push(btn('bulk-copy-rows', 'grid', t('bk.copyRows'), () => copyText(poTable(orders, { status: statusOf }), tn('bk.copiedRows', orders.length)),
      { title: t('ra.copyRowTip') }));
  }
  // Their owner (1.66): one dialog for all of them.
  if (ctx.ownership && orders.length) parts.push(btn('bulk-owner', 'userCheck', t('ow.bulk'), () => { openOwnerDialog(ctx, orders); }, { title: t('ow.bulkTip') }));
  // The budget line they go on (1.93, Budgets).
  if (ctx.budgets?.active && orders.length) parts.push(btn('bulk-budget', 'target', t('bb.bulk'), () => openBudgetLink(ctx, orders.map((o) => linkItemOf(ctx, o))), { title: t('bb.bulkTip') }));
  // Their attributes (1.97): the same values given to all of them.
  if (attributesOn(ctx) && orders.length) parts.push(btn('bulk-attributes', 'edit', t('at.bulk'), () => { openAttributesDialog(ctx, orders); }, { title: t('at.bulkTip') }));
  if (exportRows) parts.push(btn('bulk-export', 'download', t('bk.export'), () => exportRows(rows)));

  // Each tag, ticked when every ticked PO has it: a click gives it to all of them, or takes it off all of them.
  function tagItems(close, now) {
    const items = now.tags.map((tag) => {
      const having = orders.filter((o) => tagsOfOrder(now, o).some((x) => x.id === tag.id)).length;
      const all = having === orders.length;
      const item = menuItem({
        iconName: all ? 'check' : having ? 'minus' : 'tag', title: tag.name, testId: 'bulk-tag-item',
        subtitle: all ? t('bk.tagAll') : having ? t('bk.tagSome', { n: having }) : null,
        onClick: async () => {
          close();
          await toggleTag(tag, all, now);
        },
      });
      item.dataset.tag = tag.name;
      return item;
    });
    if (now.tags.length < MARK_LIMITS.tags) {
      items.push(menuItem({
        iconName: 'plus', title: t('bk.newTag'), testId: 'bulk-tag-new',
        onClick: async () => {
          close();
          const name = await promptDialog({ title: t('bk.newTag'), label: t('mk.tagName') });
          if (!name) return;
          let made = null;
          try {
            await writeMarks((m) => {
              const out = createTag(m, name);
              made = out.tag;
              return out.marks;
            });
          } catch (err) {
            toast(errorText(err), 'bad', 6000);
            return;
          }
          if (made) await toggleTag(made, false, await readMarks());
          else toast(t('bk.tagRefused', { name }), 'bad', 6000);
        },
      }));
    }
    return items;
  }

  async function toggleTag(tag, off, now) {
    const had = new Map(orders.map((o) => [o, tagsOfOrder(now, o).some((x) => x.id === tag.id)]));
    const written = await writeMarks((m) => orders.reduce((acc, o) => (off ? removeTag(acc, o, tag.id) : addTag(acc, o, tag.id)), m));
    const missed = off ? 0 : orders.filter((o) => !tagsOfOrder(written, o).some((x) => x.id === tag.id)).length;
    if (missed) toast(tn('bk.tagsFull', missed), 'bad', 8000);
    said(tn(off ? 'bk.untagged' : 'bk.tagged', orders.length - missed, { tag: tag.name }),
      () => writeMarks((m) => [...had].reduce((acc, [o, has]) => (has ? addTag(acc, o, tag.id) : removeTag(acc, o, tag.id)), m)));
  }

  return h('div', { class: 'bulk-bar', role: 'toolbar', 'aria-label': t('bk.toolbar'), 'data-testid': 'bulk-bar' }, ...parts);
}
