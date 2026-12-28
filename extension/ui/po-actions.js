// The ⋮ menu of a PO in a list (My purchase orders, Receipts): what can be done with it from the list.
import { t, getLanguage } from '../lib/i18n.js';
import { openExternal } from './open.js';
import { isFavorite, isManaged } from '../lib/marks.js';
import { poSummary, poTable } from '../lib/po-text.js';
import { copyText, toast } from './components.js';
import { lifeOf, phaseText } from './lifecycle.js';
import { toggleFavorite, setManagedOf } from './marks.js';
import { rowMenu } from './row-menu.js';
import { isOn, hrefOf } from '../lib/features.js';
import { todayIso, dateFormat, localeOf } from '../lib/format.js';
import { addMonths, monthsOfOrder, inValidationWindow, validationDayOf } from '../lib/receipt-months.js';
import { poTables } from '../lib/reports.js';
import { saveTables } from './exports.js';
import { chaseMenuItems } from './chase.js';
import { poPdfItem } from './po-pdf.js';

// `open(focus)`: its details (focus 'attachments' shows those first); `useAgain()`: a new draft from it (with its tip);
// `renew()`: its Renew entry (ui/renew.js renewItem; null without a period);
// `receive()`: its receipt (an approved PO still to receive); `marks`: the favorites, for the star; `onSupplier(o)`: the
// list narrowed to its supplier's POs.
// This month's receipt, or last month's while finance has not validated it yet (lib/receipt-months.js): marked not
// required in this browser, or required again.
function monthItems(ctx, o, life) {
  if (!ctx.setNotRequired || !['due', 'late', 'notStarted', 'missing', 'notRequired'].includes(life.month)) return [];
  const today = todayIso();
  const month = today.slice(0, 7);
  const prev = addMonths(month, -1);
  const entry = monthsOfOrder(ctx.receiptMonths, o);
  const name = (ym) => dateFormat(localeOf(getLanguage()), { month: 'long' }).format(new Date(`${ym}-01T00:00:00`));
  const mark = (ym, on) => async () => {
    await ctx.setNotRequired(o, ym, on);
    toast(t(on ? 'rm.marked' : 'rm.unmarked', { month: name(ym), po: o.number }));
  };
  const items = [entry?.nr?.[month]
    ? { id: 'required', iconName: 'refresh', label: t('rm.required'), title: t('rm.requiredTip'), onSelect: mark(month, false) }
    : { id: 'not-required', iconName: 'eyeOff', label: t('rm.notRequired'), title: t('rm.notRequiredTip'), onSelect: mark(month, true) }];
  if (inValidationWindow(today, validationDayOf(ctx.settings))) {
    if (entry?.nr?.[prev]) items.push({ id: 'required-prev', iconName: 'refresh', label: t('rm.requiredPrev', { month: name(prev) }), onSelect: mark(prev, false) });
    else if (life.month === 'missing') items.push({ id: 'not-required-prev', iconName: 'eyeOff', label: t('rm.notRequiredPrev', { month: name(prev) }), title: t('rm.notRequiredTip'), onSelect: mark(prev, true) });
  }
  return items;
}

async function exportPo(ctx, o, status) {
  toast(t('ra.exporting', { po: o.number }), 'info');
  let lines = null;
  try {
    lines = (await ctx.service.orderLines(o, { receiptPage: true })).lines;
  } catch { /* the header alone */ }
  await saveTables({ name: t('rp.po.file', { po: o.number }), tables: poTables(o, lines, { status }), format: 'xlsx', settings: ctx.settings });
  if (!lines) toast(t('ra.exportedHeaderOnly', { po: o.number }), 'info', 6000);
}

// "Managed by me" on or off, for a colleague's PO (none for the user's own).
export function managedItem(o, managedMarks) {
  if (!managedMarks || o?.mine !== false || !o.number) return null;
  const managed = isManaged(managedMarks(), o);
  return {
    id: 'managed', iconName: managed ? 'userCheck' : 'userPlus', label: t(managed ? 'mg.unmark' : 'mg.mark'), title: t(managed ? 'mg.unmarkTip' : 'mg.markTip'),
    onSelect: () => setManagedOf(o, !managed),
  };
}

// `managedMarks()`: the marks as stored (lib/marks.js), for "Managed by me", which shows whether favorites and tags do or not.
export function poMenu(ctx, o, { sent = null, open, useAgain = null, useTip = '', receive = null, marks = null, managedMarks = null, onSupplier = null, renew = null } = {}) {
  return rowMenu({
    label: t('ra.actions', { po: o.number }),
    items: () => {
      const life = lifeOf(ctx, { order: o, sent });
      const status = phaseText(life);
      const vdocUrl = life.docId ? ctx.vdoc?.documentUrl(life.docId) : null;
      const favorite = marks ? isFavorite(marks, o) : false;
      const supplier = o.supplierName || o.supplierCode;
      return [
        { id: 'details', iconName: 'file', label: t('ra.details'), onSelect: () => open() },
        receive ? { id: 'receive', iconName: 'truck', label: t('ra.receive'), onSelect: receive } : null,
        ...monthItems(ctx, o, life),
        // Ask its owner to receive it, or its approver to approve it (1.66, ui/chase.js).
        ...chaseMenuItems(ctx, o, life),
        useAgain ? { id: 'use', iconName: 'copy', label: t('or.useAgain'), title: useTip, onSelect: useAgain } : null,
        renew ? renew() : null,
        'sep',
        { id: 'copy-number', iconName: 'hash', label: t('ra.copyNumber'), onSelect: () => copyText(o.number, t('ra.copiedNumber', { po: o.number })) },
        { id: 'copy-summary', iconName: 'clipboard', label: t('ra.copySummary'), title: t('ra.copySummaryTip'), onSelect: () => copyText(poSummary(o, { status }), t('ra.copiedSummary')) },
        { id: 'copy-row', iconName: 'grid', label: t('ra.copyRow'), title: t('ra.copyRowTip'), onSelect: () => copyText(poTable([o], { status: () => status }), t('ra.copiedRow')) },
        // Its header and lines as Talentia gives them (read as its details are), in an Excel file (Reports on).
        isOn(ctx.settings, 'reports') ? { id: 'export', iconName: 'download', label: t('ra.export'), title: t('ra.exportTip'), onSelect: () => exportPo(ctx, o, status) } : null,
        'sep',
        marks ? { id: 'favorite', iconName: favorite ? 'starFilled' : 'star', label: t(favorite ? 'mk.unfavorite' : 'mk.favorite'), onSelect: () => toggleFavorite(o) } : null,
        managedItem(o, managedMarks),
        { id: 'attachments', iconName: 'paperclip', label: t('ra.attachments'), onSelect: () => open('attachments') },
        poPdfItem(ctx, o),
        vdocUrl ? { id: 'vdoc', iconName: 'external', label: t('vd.openDoc'), onSelect: () => openExternal(vdocUrl) } : null,
        'sep',
        onSupplier && supplier ? { id: 'supplier', iconName: 'filter', label: t('ra.supplierPos', { supplier }), onSelect: () => onSupplier(o) } : null,
        // Everyone's POs with its supplier this fiscal year, in Spend analysis (lib/insights.js groupKey: its code).
        supplier && isOn(ctx.settings, 'analysis') ? {
          id: 'spend', iconName: 'barChart', label: t('ra.spend', { supplier }),
          onSelect: () => { location.hash = hrefOf('analysis', { by: 'supplier', split: 'quarter', measure: 'total', scope: 'all', period: 'fy', open: o.supplierCode || supplier }); },
        } : null,
      ];
    },
  });
}
