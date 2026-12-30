import { h, icon, clear, keepFocus } from '../ui/dom.js';
import { autoReceived } from '../lib/auto-receipt.js';
import { guideLink } from '../ui/guide-link.js';
import { openModal, busyClick, linkButton, promptDialog, toast, dataWait } from '../ui/components.js';
import { closePoDialog, closeOffered } from '../ui/close-po.js';
import { closedWithMissing } from '../lib/close-po.js';
import { receiptHistory } from '../ui/receipt-history.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayMoney, displayDate, displayNumber, lineTotal, todayIso } from '../lib/format.js';
import { draftTotal, cloneAsNewDraft, lineReference } from '../lib/model.js';
import * as store from '../lib/store.js';
import { lifeOf, lifecycleTimeline, phaseChip, phaseText, poBoostTag, whenText, vdocActionUrl, noteText, mailOffered, mailButton } from '../ui/lifecycle.js';
import { monthBox } from '../ui/receipt-months.js';
import { budgetView, otherUserButtons } from '../ui/approval.js';
import { budgetLineBlock } from '../ui/budget-link.js';
import { paceCard, lineMeter } from '../ui/pace.js';
import { wholePct } from '../lib/pace.js';
import { markEditor, managedSwitch } from '../ui/marks.js';
import { canOpenPoPdf, openPoPdf } from '../ui/po-pdf.js';
import { attachmentsBlock } from '../ui/attachments.js';
import { createSorter } from '../ui/sort.js';
import { isOn } from '../lib/features.js';
import { closedLife, closedStateOf, closedParams, stageOf, closedEntryOf, neverReceivedOf } from '../lib/stages.js';
import { openReceiptDialog, receivable, listsAfterWrite } from '../ui/receipt.js';
import { totalReceiptDialog } from '../ui/total-receipt.js';
import { totalOffered } from '../lib/total-receipt.js';
import { rowMenu } from '../ui/row-menu.js';
import { lastQuantities } from '../lib/receipts.js';
import { lockBanner } from '../ui/receipt-lock.js';
import { planBox } from '../ui/companion.js';
import { servicePoPanel } from '../ui/service-po.js';
import { linksPanel } from '../ui/links.js';
import { attributesPanel } from '../ui/attributes.js';
import { attributesOn } from '../ui/attributes-state.js';
import { unitsOfLines } from '../lib/receipt-plan.js';
import { linesOfUnits, unitsKey, draftUnitsLines } from '../lib/po-units.js';
import { rateOf, estimatedUnits, unitsText, ownUnitsText, unitName } from '../lib/po-rates.js';
import { dayRateDialog } from '../ui/day-rate.js';
import { notesPanel } from '../ui/po-notes.js';
import { followupBlock } from '../ui/followups.js';
import { personEl, nameOfLogin } from '../ui/people.js';
import { renewalReason, periodText, remindLaterDialog, hideRenewalDialog } from '../ui/renew.js';
import { orderKey } from '../lib/po-key.js';
import { ownerPanel } from '../ui/owner.js';
import { savedCopyBanner } from '../ui/saved-copy.js';
import { entityLink } from '../ui/entity-link.js';
import { poTabsOf } from '../lib/tab-order.js';
import { ageOf } from '../lib/freshness.js';
import { poPaymentsBlock, payOn } from '../ui/payments.js';

// Dialogs open per PO: opening the same one again (a second click, a double click) shows the one already open.
const openDialogs = new Map();
// The rate behind a PO's units shown (1.59): asked once, kept for the next PO pages of this tab.
let rateShown = false;

// Label and value pairs, those without a value left out (also the review's: views/review.js).
export const kv = (rows) => h('div', { class: 'kv' }, ...rows.filter(([, v]) => v != null && v !== '').flatMap(([k, v]) => [h('div', { class: 'k' }, k), h('div', { class: 'v' }, v)]));

// A PO from A to Z: its timeline (Talentia, VDoc's approval levels, supplier e-mail, receipt) next to its header,
// what is received against its period (ui/pace.js), VDoc budget and lines. Also shows PO Boost's own send records
// Talentia does not show (`order` null).
// Read-only: Talentia's view of the lines and VDoc's order page are reads.
//   sent: PO Boost's send record; compared: how far Talentia could be compared (records only);
//   onUseAgain(): starts a new draft from it; onCheck(): re-checks PO Boost's send record;
//   onRenew(): a new draft for its next period (ui/renew.js); renewal: why renewing it is suggested now (ui/renew.js
//   renewalsOf), shown under its key figures.
// `focus`: 'attachments' to show them first (after a send).
// `archived`: `order` is a PO Talentia's lists no longer show (lib/stages.js orderFromLedger): what PO Boost kept of it,
// nothing read from Talentia (it would not find it).
// The page follows the PO's stage (lib/stages.js, 1.28): its key figures first (who it waits for and since when; what
// is received and still to receive; how it ended), its main action (Receive), then its sections in tabs (1.62), one at a
// time: Overview (its progress, with the budget while in approval, what is received against time once approved),
// Receipts, Lines, Notes (the user's own and the shared ones), Files and Details (its header, the budget once approved,
// what PO Boost sent). Each figure shows once: the tabs say what is not in the key figures.
// `notice` (1.77): what was just done, said at its top (the page opened again after a write); `receive`: its Receive opened
// at once (a service's page asked to receive it in Talentia anyway, when it can be received). `periodDraft`: the period
// editor of the page this one replaces (ui/pace.js), open again with what was typed.
export function openPoDetails(ctx, order, { sent = null, compared = 'full', onUseAgain = null, onCheck = null, onRenew = null, renewal = null, focus = null, archived = false, notice = '', receive = false, periodDraft = null } = {}) {
  const key = order ? `po:${orderKey(order)}` : `rec:${sent?.id || sent?.draftId || ''}`;
  if (openDialogs.get(key)?.open) return openDialogs.get(key);
  const lang = getLanguage();
  // How a PO no longer listed to receive ended, in words (1.77.1: locked, with what was released).
  const endedText = (e) => (closedStateOf(e) === 'final' && neverReceivedOf(e) <= 0.005 ? t('lc.closed.finalNone')
    : t(`lc.closed.${closedStateOf(e)}`, closedParams(e, (n) => displayMoney(n, lang))));
  const raw = order?.raw || {};
  const po = order?.number || sent?.poNumber || '';
  let record = sent;
  const draft = () => record?.draft || null;
  // VDoc follows POs in its workflow (8) and approved ones (2); a PO being entered (0) is not there yet.
  // A PO Talentia lists among those received in full or closed (1.52, lib/talentia/service.js loadClosedOrders): closed,
  // and read from Talentia like any listed PO (its lines, receipts, invoices, attachments).
  const closedListed = !!order && !archived && (order.source === 'received' || order.source === 'closed');
  const closedEntry = () => (closedListed ? closedEntryOf(order) : order?.ledger);
  const inVdoc = !!order && !archived && !closedListed && ['8', '2'].includes(String(order.status)) && !!ctx.vdoc?.enabled;
  // A PO Talentia lists: its lines, attachments and what is received against its period are read from Talentia.
  const listed = !!order && !archived;
  let vdoc = inVdoc ? { status: 'loading', found: false } : null;
  let generation = 0;
  // Received against time: the lines are shown against the same period as the PO.
  let paceBox = null;
  let pace = null;
  let lines = null;
  // The facts as last drawn (drawn again once the lines, or the last receipt's quantities, are known).
  let factsLife = null;
  // Still being read: the last receipt's quantities from PO Boost's journal (the lines: linesPending).
  let bookedPending = false;
  // Its receipts (ui/receipt-history.js), once drawn.
  let receiptsBox = null;
  let payBox = null;
  // Its units as remembered (lib/po-units.js), or as the PO PO Boost sent had them: the page counts in units at once,
  // while Talentia's lines are read again (1.49).
  const knownLines = () => (order ? linesOfUnits(ctx.poUnits?.[unitsKey(order)]) : null) || (record?.draft ? draftUnitsLines(record.draft) : null);
  const unitLines = () => lines || knownLines();
  let lastBooked = null;
  // A Talentia PO can be a favorite and carry tags, and have attachments.
  let markBox = null;
  let linesPending = false;
  // "Managed by me" (1.43), for a colleague's PO: it then counts as the user's own.
  const managedBox = order?.mine === false && order.number ? managedSwitch(order) : null;
  // Its owner (1.66, ui/owner.js): a PO of Talentia's, listed or kept by PO Boost.
  const ownerBox = order?.number && ctx.ownership ? ownerPanel(ctx, order) : null;
  let attachBox = null;
  let linksBox = null;
  let attributesBox = null;
  let svcPoBox = null;
  let stopSvcRefresh = null;
  // How many POs it is linked to (1.70), in its header: opens its Linked POs tab.
  const linkedChip = h('button', { type: 'button', class: 'chip lk-chip', 'data-testid': 'po-linked', hidden: true, 'aria-label': t('pd.tab.links'), onclick: () => select('links', { focusTab: true }) });
  let footer = [];
  // Closed from here (1.72), its replacement to be linked: its page opens again on Linked POs.
  let linkAfter = false;
  // The stage the page is laid out for, as when it opened (what VDoc says later updates the figures, not the layout).
  const stage = archived || closedListed ? 'closed' : !order ? 'record' : stageOf(lifeOf(ctx, { order, sent }));
  // Back in approval, the page shows no period: one being edited is said not saved, never dropped unsaid.
  if (periodDraft && stage === 'approval') toast(t('pace.dropped'), 'bad', 10000);

  // Its top bar (1.83), for a PO Talentia lists: its star and tags, when it was read and Refresh, beside its number.
  const topBar = listed ? h('div', { class: 'pd-top', 'data-testid': 'po-top' }) : null;
  // When what is shown of it was read from Talentia (its row, alone or with its list; 0: not known).
  let readAt = listed ? ctx.service.orderReadAt?.(order) || 0 : 0;
  const readAgo = listed ? h('span', { class: 'pd-read-ago', 'data-testid': 'po-read-ago', hidden: true }) : null;
  const refreshBtn = listed ? h('button', {
    type: 'button', class: 'btn ghost sm icon-only pd-refresh', 'data-testid': 'po-refresh-btn', 'aria-label': t('pd.refresh'), title: t('pd.refreshTip'),
    onclick: () => forceRefresh(),
  }, icon('refresh', { size: 16 })) : null;
  // A refresh, or a write's reading again, running (refreshAfterWrite).
  let refreshing = false;
  // The page drawn (what Refresh waits for is known from then on).
  let barReady = false;
  let budgetLine = null;
  const onWriting = () => { if (modal.open) drawRefreshBtn(); };

  const onVdocChange = () => {
    if (!modal.open) return;
    // Signed in meanwhile (in the tab Connect opened, or in VDoc itself): read again. Otherwise show what VDoc says now.
    if (['signed_out', 'other_user'].includes(vdoc?.status) && ctx.vdoc.state.status === 'ok') loadVdoc();
    else renderProgress();
  };
  const onBudgets = () => { if (modal.open) budgetLine?.refresh(); };
  const modal = openModal({
    title: po ? t('pd.title', { po }) : t('pd.titleRecord'), testId: 'po-details', size: 'xl', headExtra: topBar,
    onClose: () => {
      openDialogs.delete(key);
      ctx.service.removeEventListener?.('writing', onWriting);
      topFit?.disconnect();
      ctx.vdoc?.removeEventListener('change', onVdocChange);
      ctx.budgets?.removeEventListener('change', onBudgets);
      ctx.lockEvents?.removeEventListener('change', onLocks);
      ctx.clock?.removeEventListener('tick', onClock);
      receiptsBox?.dispose();
      notesBox?.dispose();
      paceBox?.dispose();
      markBox?.dispose();
      managedBox?.dispose();
      ownerBox?.dispose();
      attachBox?.dispose();
      linksBox?.dispose();
      attributesBox?.dispose();
      svcPoBox?.dispose?.();
      stopSvcRefresh?.();
      saved?.dispose();
      payBox?.dispose();
    },
  });
  openDialogs.set(key, modal);
  // Known only from what PO Boost kept (ui/saved-copy.js): looked for in Talentia. Found, the page opens as the normal
  // one, on the same tab, never over what the user is typing or a dialog above it.
  let typed = false;
  if (archived) modal.el.addEventListener('input', () => { typed = true; });
  const busyHere = () => childOpen || typed || (modal.el.contains(document.activeElement) && document.activeElement.matches('input, textarea, .lf-field'))
    || [...document.querySelectorAll('.modal-backdrop')].at(-1) !== modal.el.parentElement;
  const saved = archived && order?.ledger ? savedCopyBanner(ctx, order, {
    busy: busyHere,
    show: (now) => {
      if (!modal.open) return;
      const tab = current;
      modal.close();
      openPoDetails(ctx, now, { sent: record, onUseAgain, onCheck, onRenew, renewal, focus: tab });
    },
  }) : null;
  // Talentia's lines, read once; their session then opens the PO's attachments without opening another.
  const linesRead = listed ? ctx.service.orderLines(order) : null;
  linesPending = !!linesRead;
  if (listed) {
    // Favorites and tags, when shown (Settings & help).
    markBox = isOn(ctx.settings, 'marks') ? markEditor(order, { compact: true }) : null;
    // While files are being sent the dialog stays open, whatever closes it: it would lose what Talentia kept.
    attachBox = attachmentsBlock(ctx, order, {
      session: linesRead.then((r) => (r.lines ? r.session : false), () => null),
      onLoaded: () => {
        if (!modal.open) return;
        renderVdocBox();
        setCount('files', attachBox.count);
      },
      onBusy: (busy) => {
        modal.setDismissible(!busy);
        for (const button of footer) button.disabled = busy;
        if (!busy) setCount('files', attachBox.count);
        drawRefreshBtn();
      },
    });
    paceBox = makePace();
    topBar.append(...[markBox?.el, h('span', { class: 'pd-top-gap' }), readAgo, refreshBtn].filter(Boolean));
    ctx.service.addEventListener?.('writing', onWriting);
  }
  // Its tags fold into "+N" as the room beside its number changes.
  const topFit = markBox && typeof ResizeObserver === 'function' ? new ResizeObserver(() => markBox?.fit()) : null;
  if (topFit) topFit.observe(topBar);

  // "Read 3 min ago": kept up to date with the clock (onClock).
  function drawReadAgo() {
    if (!readAgo) return;
    const a = ageOf(readAt);
    readAgo.hidden = !a;
    if (!a) return;
    readAgo.textContent = t('pd.readAgo', { ago: a.unit === 'now' ? t('df.ago.now') : tn(`df.ago.${a.unit}`, a.n) });
    const at = new Date(readAt);
    readAgo.title = t('pd.readTip', { time: `${todayIso(at)} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` });
  }
  drawReadAgo();
  // Refresh waits while the PO is being read again or written to (here, in a dialog over the page, or its files sent).
  const refreshBusy = () => refreshing || childOpen || !!attachBox?.busy || !!ctx.service.writingTo?.(order);
  function drawRefreshBtn() {
    if (!refreshBtn || !barReady) return;
    const busy = refreshBusy();
    // Not `disabled`: a disabled button loses the keyboard's focus. Clicks are ignored all the same.
    refreshBtn.setAttribute('aria-disabled', String(busy));
    refreshBtn.classList.toggle('pd-wait', busy);
    refreshBtn.setAttribute('aria-busy', String(refreshing));
    refreshBtn.title = busy && !refreshing ? t('pd.refreshBusy') : t('pd.refreshTip');
  }
  // Refresh (1.83): the PO read again from Talentia as after a write (refreshAfterWrite), what PO Boost kept of it
  // forgotten first; the page drawn again in place (opened again on the same tab when its layout changed).
  function forceRefresh() {
    if (!refreshBtn || refreshBusy()) return null;
    return refreshAfterWrite(() => '', { force: true, focus: () => (current === 'files' ? 'attachments' : current) });
  }

  function makePace() {
    return paceCard(order, {
      timed: isOn(ctx.settings, 'pace'),
      draft: periodDraft,
      onRender: (p) => {
        pace = p;
        renderLines();
      },
    });
  }

  const date = (v) => (v ? displayDate(String(v).slice(0, 10), lang) : '');
  const block = (title, ...children) => h('div', { class: 'review-block' }, h('h4', null, title), ...children);
  const skeleton = (rows) => h('div', { class: 'pd-skeleton' }, h('span', { class: 'sr-only' }, t('pd.loadingLines')),
    ...Array.from({ length: rows }, () => h('div', { class: 'skeleton', 'aria-hidden': 'true' })));

  // Buttons made once: a running one stays busy whatever is redrawn around it.
  const checkBtn = onCheck ? h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'po-check',
    onclick: busyClick(async () => {
      await onCheck();
      record = (await store.get(store.KEYS.history, [])).find((e) => e.id === record.id) || record;
      renderProgress();
    }),
  }, icon('refresh', { size: 14 }), t('or.check')) : null;
  const connectBtn = h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'po-approval-connect', onclick: busyClick(() => ctx.connectVdoc()) },
    icon('login', { size: 14 }), t('vd.connect'));
  const retryBtn = h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-approval-retry', onclick: busyClick(() => loadVdoc()) },
    icon('refresh', { size: 14 }), t('vd.checkAgain'));
  const saveTemplateBtn = draft() && isOn(ctx.settings, 'templates') ? h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'po-save-template',
    onclick: busyClick(async () => {
      const name = await promptDialog({ title: t('np.saveTemplate'), label: t('tp.namePrompt'), value: draft().description || '' });
      if (!name) return;
      const tpl = { id: 't_' + Date.now().toString(36), name, createdAt: Date.now(), draft: cloneAsNewDraft(draft()) };
      await store.update(store.KEYS.templates, (all) => [tpl, ...all], []);
      toast(t('tp.saved'));
    }),
  }, icon('save', { size: 14 }), t('np.saveTemplate')) : null;
  // The PO's own PDF in VDoc (1.95): at any stage, the saved copy too. Its page is read again on each click (the window
  // may have been open a long time).
  const pdfCompany = order?.company || record?.draft?.company || record?.company || '';
  const pdfBtn = canOpenPoPdf(ctx, po) ? h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'po-pdf',
    onclick: busyClick(() => openPoPdf(ctx, { number: po, company: pdfCompany })),
  }, icon('file', { size: 14 }), t('vd.pdf')) : null;

  const head = h('div', { class: 'pd-head' });
  const facts = h('div', { class: 'pd-facts', 'data-testid': 'po-facts', 'data-stage': stage });
  // Locked in Talentia (1.48): said above the figures while it is known, and followed while the page is open.
  const lockBox = h('div', { class: 'pd-lock' });
  const renderLock = () => lockBox.replaceChildren(...[stage === 'active' && listed ? lockBanner(ctx, order, { onCheck: () => checkLock(true) }) : null].filter(Boolean));
  // Still locked? Asked by the user (said whatever Talentia answers), or by itself as the page opens (1.56, quietly; a PO
  // found free is said by the app, once).
  async function checkLock(manual) {
    try {
      const out = await ctx.checkLock(order, { manual });
      // Free: its banner (and the button pressed) gone, Receive takes the focus.
      const lost = !document.activeElement || document.activeElement === document.body || lockBox.contains(document.activeElement);
      if (manual && out === 'free' && lost && receiveBtn?.isConnected) receiveBtn.focus();
      if (!manual || !out || out === 'free') return;
      toast(t(`lock.${out === 'locked' ? 'still' : out}`, { po: order.number }), 'info', 7000);
    } catch (err) {
      if (manual) toast(t('lock.checkFailed', { po: order.number, error: errorText(err) }), 'bad', 10000);
    }
  }
  // The month's last hours (1.54): its state says the time left, kept up to date.
  const onClock = () => {
    if (!modal.open) return;
    renderProgress();
    drawReadAgo();
  };
  const onLocks = () => {
    if (!modal.open) return;
    renderLock();
    receiptsBox?.render();
  };
  // Its period ends soon (or it is almost all received): renewing it for the next one, suggested. Postponed to a day the
  // user picks, or hidden for this PO or all of them (1.63, ui/renew.js): the banner then goes.
  const answered = (done) => { if (done) renewNote?.remove(); };
  const renewNote = onRenew && renewal && stage === 'active' && ctx.renewSuggested?.() !== false ? h('div', { class: 'banner info pd-renew', 'data-testid': 'po-renew-note' }, icon('calendar'),
    h('div', { class: 'grow' }, h('b', null, renewalReason(renewal)), ' ', t('rn.suggest', { period: periodText(renewal.next) })),
    h('div', { class: 'pd-renew-actions' },
      h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'po-renew-hide', onclick: busyClick(async () => answered(await hideRenewalDialog(ctx, order, renewal)), { quiet: true }) },
        icon('eyeOff', { size: 14 }), t('rn.hide')),
      h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-renew-later', onclick: busyClick(async () => answered(await remindLaterDialog(ctx, order, renewal)), { quiet: true }) },
        icon('clock', { size: 14 }), t('rn.later')),
      h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'po-renew', onclick: () => { modal.close(); onRenew(); } }, icon('calendar', { size: 14 }), t('rn.renewShort')))) : null;
  // Receive, right here, for an approved PO with something left to receive; the page follows what it booked.
  const receiveBtn = order && !archived ? h('button', {
    type: 'button', class: 'btn sm primary', 'data-testid': 'po-receive', title: t('rc.receiveTip', { po: order.number }),
    onclick: () => openReceive(),
  }, icon('truck', { size: 14 }), t('rc.receive')) : null;
  // A dialog over this page that writes to the PO (1.77): open meanwhile, the page opened again (its layout changed) only
  // once it is closed.
  let childOpen = false;
  const child = () => {
    childOpen = true;
    drawRefreshBtn();
    return () => {
      childOpen = false;
      drawRefreshBtn();
      afterChild();
    };
  };
  const openReceive = () => openReceiptDialog(ctx, order, {
    onDone: (r) => {
      refreshAfterWrite(receiptText(r), { row: r?.row });
      // The plan kept holds this PO (1.82): its service may be told of this receipt.
      if (r?.outcome === 'booked' && ctx.companionPlan?.live) import('../ui/service-actions.js').then((m) => m.offerTell(ctx, order, r)).catch(() => {});
    },
    onClose: child(),
  });
  // Receive's menu (1.77): everything left at once, offered only when Talentia's own row menu offers it (read with the
  // PO's lines) and something is left to receive. (Locking the PO after a receipt is an option of Receive, 1.77.1.)
  const knownDetail = listed ? ctx.service.cachedDetail?.('lines', order) : null;
  let totalOn = !!knownDetail?.totalOffered;
  // Whether that menu offers "Réception Annulation" (1.77.1, null: not known): its receipts follow it.
  let cancelOn = knownDetail?.cancelOffered ?? null;
  const signedIn = () => {
    if (ctx.service.state.status === 'connected') return true;
    toast(t('tr.signedOut'), 'info');
    return false;
  };
  const moreReceive = order && !archived ? rowMenu({
    label: t('tr.menu'), testId: 'po-receive-more',
    items: () => [
      totalOffered(order, totalOn) ? {
        id: 'total', iconName: 'truck', label: t('tr.button'), title: t('tr.buttonTip'),
        onSelect: () => signedIn() && totalReceiptDialog(ctx, order, { onDone: (r) => refreshAfterWrite(totalText(r), { row: r?.row }), onClose: child() }),
      } : null,
    ],
  }) : null;
  const moreShown = () => !!moreReceive && totalOffered(order, totalOn);
  // ----- after a write from this page or a dialog over it (1.77): the PO read again from Talentia, the page drawn again
  // in place (its figures, counts, state, progress, pace, lines and receipts), a line at its top saying what was done. While
  // it is read, "Updating from Talentia…" and the figures grayed (never shown as current). Its layout changed (received in
  // full, closed, to receive again): opened again as Talentia lists it, once the dialog over it is closed. Not read: the
  // page closed, the user told to open it again. The lists behind it follow (ui/receipt.js listsAfterWrite).
  const updatingText = h('span', null, t('pd.updating'));
  const updatingLine = h('div', { class: 'pd-updating', 'data-testid': 'po-updating', role: 'status', hidden: true }, h('span', { class: 'spinner sm' }), updatingText);
  // What a refresh could not read again (1.83): what is shown stays as read before, said here.
  const refreshLine = h('div', { class: 'banner warn pd-refresh-failed', 'data-testid': 'po-refresh-failed', role: 'alert', hidden: true });
  const showRefreshFailed = (text) => {
    refreshLine.replaceChildren(icon('alert'), h('div', { class: 'grow' }, text || ''));
    refreshLine.hidden = !text;
  };
  const doneLine = h('div', { class: 'banner ok pd-done', 'data-testid': 'po-write-done', role: 'status', hidden: true });
  let reopenWith = null;
  const showDone = (text) => {
    doneLine.replaceChildren(icon('checkCircle'), h('div', { class: 'grow' }, text || ''));
    doneLine.hidden = !text;
  };
  // What was done, from the PO read again (`now`; null when it could not be read): amounts in the PO's units when known.
  const unitText = (amount) => {
    const u = unitsOf(unitLines());
    return u ? u.text(u.of(amount)) : displayMoney(amount, lang);
  };
  // In the lines' own units, what was just received is the quantity entered.
  const receivedText = (r) => {
    const u = unitsOf(unitLines());
    if (!u || u.estimated || !r.taken?.length || r.taken.some((l) => l.byAmount)) return unitText(r.amount);
    return u.own(Math.round(r.taken.reduce((s, l) => s + l.qty, 0) * 1000) / 1000);
  };
  const leftOf = (now) => Math.max(0, Math.round(((Number(now.amount) || 0) - (Number(now.received) || 0)) * 100) / 100);
  const dayOf = (r) => displayDate(String(r?.receivedOn || r?.date || todayIso()).slice(0, 10), lang);
  const receiptText = (r) => (now) => {
    if (!['booked', 'left'].includes(r?.outcome)) return '';
    const params = { amount: receivedText(r), date: dayOf(r) };
    // Locked after it (1.77.1): what was released.
    if (r.locked && r.outcome === 'booked' && !r.listed) return t('pd.done.locked', { ...params, never: r.never || '' });
    if (!now) return t('pd.done.receiptShort', params);
    const left = leftOf(now);
    return left > 0.005 ? t('pd.done.receipt', { ...params, left: unitText(left) }) : t('pd.done.receiptFull', params);
  };
  const totalText = (r) => () => (r?.outcome === 'received' ? t('pd.done.total', { amount: unitText(r.amount), date: dayOf(r) }) : '');
  const cancelText = (r) => (now) => (r?.outcome === 'cancelled' ? t(now ? 'pd.done.cancel' : 'pd.done.cancelShort', { amount: unitText(r.amount), left: now ? unitText(leftOf(now)) : '' }) : '');
  // `force` (1.83, Refresh): read with refreshOrder (what was kept of it forgotten, after the lists' read under way); its
  // list row, their snapshot and the ledger follow it (TalentiaService.applyRow), the lists are not read again. Not read:
  // the page stays as it was, said at its top (never closed). Its lines, receipts, files, notes, linked POs, VDoc and
  // what services add (ctx.poRefresh) read again too. One at a time (refreshRun).
  let refreshRun = Promise.resolve();
  function refreshAfterWrite(textOf = () => '', options = {}) {
    const run = refreshRun.then(() => rereadNow(textOf, options));
    refreshRun = run.catch(() => {});
    return run;
  }
  async function rereadNow(textOf, { row = null, focus = null, force = false } = {}) {
    if (!modal.open) return;
    refreshing = true;
    drawRefreshBtn();
    try {
      await rereadPage(textOf, { row, focus, force });
    } finally {
      refreshing = false;
      if (modal.open) drawRefreshBtn();
    }
  }
  async function rereadPage(textOf, { row, focus, force }) {
    const pd = modal.el.querySelector('.pd');
    const unstale = () => {
      pd?.classList.remove('pd-stale');
      pd?.removeAttribute('aria-busy');
      updatingLine.hidden = true;
    };
    pd?.classList.add('pd-stale');
    pd?.setAttribute('aria-busy', 'true');
    updatingText.textContent = t(force ? 'pd.refreshing' : 'pd.updating');
    updatingLine.hidden = false;
    doneLine.hidden = true;
    refreshLine.hidden = true;
    let now = null;
    let failure = null;
    try {
      now = force ? await ctx.service.refreshOrder(order) : await ctx.service.rereadOrder(order, { row });
    } catch (err) {
      failure = err;
      now = null;
    }
    if (!force) listsAfterWrite(ctx);
    if (!modal.open) return;
    if (!now && force) {
      unstale();
      showRefreshFailed(failure ? t('pd.refresh.failed', { error: errorText(failure) }) : t('pd.refresh.notListed'));
      return;
    }
    if (now) readAt = Date.now();
    if (!now) {
      // Never shown as current: closed (once the dialog over it is), the user told to open it again.
      gone = [textOf(null), t('pd.reopen')].filter(Boolean).join(' ');
      if (!childOpen) afterChild();
      return;
    }
    const text = textOf(now);
    // Its stage, Talentia status or closed state changed: drawn anew (another set of actions and banners).
    const layout = (o) => [o.source === 'reception' ? 'active' : 'closed', String(o.status ?? ''), String(o.raw?.isSolde ?? '') === 'true'].join('|');
    if (layout(now) !== layout(order)) {
      reopenWith = { now, text, focus };
      if (!childOpen) reopen();
      return;
    }
    Object.assign(order, now);
    // Its lines, read again too before it is shown current (what each received, what Talentia's menu offers now).
    let linesFailure = null;
    const read = await ctx.service.orderLines(order).catch((err) => {
      linesFailure = err;
      return null;
    });
    if (!modal.open) return;
    unstale();
    drawReadAgo();
    if (read?.lines) {
      lines = read.lines;
      totalOn = !!read.totalOffered;
      cancelOn = read.cancelOffered ?? null;
      setCount('lines', lines.length);
      renderLines();
      ctx.budgets?.keepLines(order, lines).catch(() => {});
    }
    budgetLine?.refresh();
    paceBox?.refresh();
    renderProgress();
    readLastBooked();
    if (!force) {
      receiptsBox?.reload();
      showDone(text);
      if (linesFailure) showRefreshFailed(t('pd.refresh.partly', { what: `${t('pd.refresh.lines')} (${errorText(linesFailure)})` }));
      return;
    }
    // Refresh: the rest read again too (each part says itself what it could not read), in the session its lines opened.
    if (read?.lines) ctx.rememberUnits?.(order, read.lines);
    const parts = [
      receiptsBox?.reload(),
      attachBox?.reload?.(read?.lines ? read.session : null),
      notesBox?.reload?.(),
      linksBox?.refresh?.(),
      attributesBox?.refresh?.(),
      inVdoc ? loadVdoc() : null,
    ];
    const hooks = ctx.poRefresh ? ctx.poRefresh.run(order).catch((err) => [err]) : Promise.resolve([]);
    const [failed] = await Promise.all([hooks, Promise.allSettled(parts)]);
    if (!modal.open) return;
    drawPlan();
    const missed = [linesFailure ? `${t('pd.refresh.lines')} (${errorText(linesFailure)})` : null, ...failed.map((err) => errorText(err))].filter(Boolean);
    showRefreshFailed(missed.length ? t('pd.refresh.partly', { what: missed.join(' · ') }) : '');
  }
  let gone = null;
  function afterChild() {
    if (gone != null && modal.open) {
      const text = gone;
      gone = null;
      modal.close();
      toast(text, 'info', 10000);
      return;
    }
    reopen();
  }
  function reopen() {
    if (!reopenWith || !modal.open) return;
    const { now, text, focus } = reopenWith;
    reopenWith = null;
    // A period being edited goes on in the page opened again (1.100.1).
    const periodDraft = paceBox?.draft() || null;
    modal.close();
    openPoDetails(ctx, now, { sent: record, onUseAgain, onCheck, onRenew, renewal, notice: text, focus: typeof focus === 'function' ? focus() : focus, periodDraft });
  }
  const vdocBox = h('div');
  const progressBody = h('div');
  const progress = h('section', { class: 'pd-progress', 'data-testid': 'po-approval', 'data-status': vdoc ? 'loading' : 'none' },
    h('h4', null, t('pd.progress')), vdocBox, progressBody);
  // VDoc's budget: while the PO is in approval only (1.93).
  const vdocBudget = stage === 'approval';
  const budgetBox = h('div', { class: 'review-block', hidden: true, 'data-testid': 'po-budget-block' });
  const linesBox = h('div', { 'data-testid': 'po-lines' }, skeleton(3));
  // Drawn once the tabs exist (1.62).
  let fitOverview = () => {};

  function renderProgress() {
    const found = vdoc?.found ? vdoc : null;
    const life = archived || closedListed ? closedLife(closedEntry()) : lifeOf(ctx, { order, sent: record, history: found?.doc.history || null, compared });
    const actions = {};
    // PO Boost sends the e-mail itself (1.101): VDoc stays one click away beside it.
    if (mailOffered(ctx, life, order) && !archived && !closedListed) {
      const href = found?.taskUrl || vdocActionUrl(ctx, life);
      actions.email = [mailButton(ctx, order, 'po-next'), href ? linkButton({ href, label: t('vd.openDoc'), testId: 'po-next-vdoc' }) : null].filter(Boolean);
    } else if (life.next === 'email' || life.next === 'approve') {
      const href = found?.taskUrl || vdocActionUrl(ctx, life);
      if (href) {
        actions[life.next === 'email' ? 'email' : 'approval'] = [linkButton({
          href, label: t(`lc.next.${life.next}`), iconName: life.next === 'email' ? 'send' : 'check', cls: 'btn sm primary', title: t(`lc.next.${life.next}Tip`), testId: 'po-next',
        })];
      }
    }
    if (order && vdoc && ctx.vdocMail?.offered && life.byId?.email?.status === 'done' && life.docId) {
      actions.email = [h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-mail-view', onclick: () => ctx.openMail(order, { view: true }) }, icon('send', { size: 14 }), t('ms.view'))];
    }
    if (checkBtn && (life.next === 'check' || life.recordNeedsCheck || (!order && record))) {
      actions[life.byId.created.status === 'attention' ? 'created' : 'submitted'] = [checkBtn];
    }
    const receipt = archived || closedListed ? h('div', { class: 'tl-detail', 'data-testid': 'po-closed-hint' }, closedHint(life)) : order ? monthBox(ctx, order, life, { onChange: renderProgress }) : null;
    progressBody.replaceChildren(lifecycleTimeline(ctx, life, { actions, comments: found?.doc.approverComments || [], extra: { receipt }, amounts: !order }));
    head.replaceChildren(
      h('div', { class: 'pd-head-main' }, phaseChip(life), record ? poBoostTag(record) : null,
        h('span', { class: 'pd-desc' }, order?.description || draft()?.description || ''), linkedChip),
      h('div', { class: 'pd-links' },
        managedBox?.el || null,
        receiveBtn && receivable(order) ? receiveBtn : null,
        receiveBtn && receivable(order) && moreShown() ? moreReceive : null,
        found?.url ? linkButton({ href: found.url, label: t('vd.openDoc'), testId: 'po-approval-open' }) : null,
        pdfBtn));
    renderFacts(life);
    renderVdocBox();
  }

  // The PO's latest receipt, as Talentia's list says it (the month's state is the header's chip).
  // Its units, when PO Boost booked it (the quantities it entered, on the same day as Talentia's latest receipt).
  function lastReceipt(units, wait = null) {
    const last = String(order?.raw?.dateReception || '').slice(0, 10);
    // Who received: their name when known (1.66).
    const by = nameOfLogin(order?.raw?.receptionBy);
    const known = /^\d{4}-\d{2}-\d{2}$/.test(last) && (Number(order?.received) || 0) > 0;
    const booked = units && lastBooked && String(lastBooked.date).slice(0, 10) === last;
    const qty = !booked ? 0 : units.estimated ? units.of(lastBooked.amount)
      : Object.values(lastBooked.quantities).reduce((s, q) => s + (Number(q) || 0), 0);
    let sub = !known ? null : qty > 0 ? (by ? t('pd.fact.unitsBy', { units: units.own(qty), by }) : units.own(qty)) : by ? t('pd.fact.by', { by }) : null;
    // Its units may still come: a small turning icon before "by …" until the lines and the journal are read.
    if (known && !qty && wait) sub = h('span', null, wait(), ' ', sub || '');
    return h('div', { class: 'pd-fact', 'data-testid': 'po-fact-last' },
      h('div', { class: 'k' }, t('pd.fact.lastReceipt')), h('div', { class: 'v' }, known ? displayDate(last, lang) : t('lc.noReceiptYet')),
      sub ? h('div', { class: 's' }, sub) : null);
  }

  // The PO in units (lib/receipt-plan.js unitsOfLines), with `text(n)`, units worked out from an amount ("12.5 days", Talentia's
  // unit code, as the lines show it), and `own(n)`, quantities Talentia or the user gave (every decimal). Without units in
  // its lines, in estimated days at the day rate the user entered (1.50, lib/po-rates.js): "≈ 57.89 days". Null otherwise,
  // and only percentages show.
  function unitsOf(rows) {
    const u = unitsOfLines(rows) || (order ? estimatedUnits(order.amount, rateOf(ctx.poRates, order)) : null);
    return u && { ...u, text: (n) => unitsText(u, n, lang), own: (n) => ownUnitsText(u, n, lang) };
  }

  // A PO whose lines have no units can be counted in days at a rate the user enters (1.50, ui/day-rate.js): offered
  // under its ordered amount once its lines are known; the estimate shown there changes it.
  const editRate = () => dayRateDialog(ctx, order, {
    onSaved: () => {
      if (!modal.open) return;
      if (factsLife) renderFacts(factsLife);
      receiptsBox?.render();
    },
  });
  const rateButton = (label, testId, tip, set) => h('button', {
    type: 'button', class: set ? 'pd-rate' : 'pd-rate est', 'data-testid': testId, 'data-tip': tip, onclick: editRate,
  }, set ? icon('calendar', { size: 12 }) : null, label, set ? null : icon('edit', { size: 12 }));

  // The rate behind the units (1.59), on request: the unit price of its lines (Talentia's), or the user's day rate (changed
  // from here). Once shown, shown on every PO page of this tab.
  function rateParts(units, rateable) {
    if (!units?.price) return { toggle: null, line: null };
    const toggle = h('button', {
      type: 'button', class: 'pd-rate pd-rate-toggle', 'data-testid': 'po-rate-show', 'aria-expanded': String(rateShown),
      'data-tip': t(rateShown ? 'pd.rate.hideTip' : 'pd.rate.showTip'),
      onclick: () => {
        rateShown = !rateShown;
        if (factsLife) renderFacts(factsLife);
        facts.querySelector('[data-testid="po-rate-show"]')?.focus();
      },
    }, icon(rateShown ? 'eyeOff' : 'eye', { size: 12 }), t('pd.rate.button'));
    const line = rateShown ? h('div', { class: 's pd-rate-line', 'data-testid': 'po-rate-value' },
      h('b', null, t('pd.rate.value', { rate: displayMoney(units.price, lang), unit: unitName(units.unit, 1, lang) })),
      h('span', { class: 'pd-rate-src' }, t(units.estimated ? 'pd.rate.mine' : 'pd.rate.lines'),
        units.estimated && rateable ? h('button', { type: 'button', class: 'pd-rate', 'data-testid': 'po-rate-change', onclick: editRate }, icon('edit', { size: 12 }), t('pd.rate.change')) : null))
      : null;
    return { toggle, line };
  }

  // A note of the PO's state; VDoc being read: with a small turning icon (1.49).
  const noteWithWait = (note) => (note.key === 'lc.note.vdocLoading' ? h('span', null, dataWait(noteText(note), { testId: 'po-fact-wait' }), ' ', noteText(note)) : noteText(note));

  // The PO's key figures, for its stage.
  function renderFacts(life) {
    factsLife = life;
    const units = unitsOf(unitLines());
    // While the lines are read and nothing is known of them, a small turning icon where their units will show (gone once
    // read, units or not).
    const waitLines = linesPending && !unitLines();
    const wait = () => dataWait(t('pd.loadingLines'), { testId: 'po-fact-wait' });
    const withUnits = (text, n) => (!text ? text : units ? `${text} / ${units.text(n)}` : waitLines ? h('span', null, `${text} / `, wait()) : text);
    const money = (n) => displayMoney(n, lang);
    const fact = (id, label, value, sub = null, tone = '', more = null) => (value == null || value === '' ? null
      : h('div', { class: `pd-fact${tone ? ` ${tone}` : ''}`, 'data-testid': `po-fact-${id}` },
        h('div', { class: 'k' }, label), h('div', { class: 'v' }, value), sub ? h('div', { class: 's' }, sub) : null, more));
    const amount = Number(order?.amount) || 0;
    const received = Number(order?.received) || 0;
    const pct = amount > 0 ? wholePct(received / amount) : null;
    const receivedUnits = units ? units.of(received) : 0;
    const rateable = listed && !!order?.number && amount > 0;
    const rate = rateParts(units, rateable);
    const unitsShown = units?.estimated && rateable ? rateButton(units.text(units.ordered), 'po-rate-edit', t('pd.rate.tip', { rate: money(units.price) }), false)
      : units ? units.own(units.ordered)
        : waitLines ? wait()
          : rateable && unitLines() ? rateButton(t('pd.rate.set'), 'po-rate-set', t('pd.rate.setTip'), true) : null;
    const orderedUnits = rate.toggle ? h('span', { class: 'pd-units' }, unitsShown, rate.toggle) : unitsShown;
    const ordered = () => fact('ordered', t('pd.ordered'), money(order.amount), orderedUnits, '', rate.line);
    const receivedSub = pct != null ? withUnits(t('or.receivedPct', { pct }), receivedUnits) : null;
    let list;
    if (stage === 'approval') {
      const step = life.byId?.approval;
      const levels = step?.levels || [];
      const days = step?.since?.ts ? Math.max(0, Math.floor((Date.now() - step.since.ts) / 864e5)) : null;
      const mine = life.who.filter((n) => ctx.vdoc?.isMe(n));
      const who = [...(mine.length ? [t('vd.you')] : []), ...life.who.filter((n) => !mine.includes(n))].join(', ');
      list = [
        ordered(),
        life.who.length
          ? fact('waiting', t('pd.fact.waitingFor'), who, days == null ? null : days ? t('pd.fact.since', { days: tn('lc.forDays', days) }) : t('pd.fact.today'), life.me ? 'you' : 'info')
          : fact('where', t('pd.fact.where'), phaseText(life), life.note ? noteWithWait(life.note) : null, life.tone),
        levels.length ? fact('levels', t('pd.fact.levels'), tn('pd.fact.levelsValue', levels.filter((l) => l.status === 'done').length, { total: levels.length }))
          : vdoc?.status === 'loading' ? fact('levels', t('pd.fact.levels'), dataWait(t('vd.reading'), { testId: 'po-fact-wait' })) : null,
        fact('created', t('pd.fact.created'), date(order.date)),
      ];
    } else if (stage === 'active') {
      list = [
        ordered(),
        fact('received', t('rc.received'), money(received), receivedSub, received > 0 ? 'ok' : ''),
        fact('remaining', t('or.col.remaining'), money(Math.max(0, amount - received)),
          pct != null ? withUnits(t('pd.fact.leftPct', { pct: Math.max(0, 100 - pct) }), units ? units.of(Math.max(0, Math.round((amount - received) * 100) / 100)) : 0) : null),
        lastReceipt(units, waitLines || bookedPending ? wait : null),
      ];
    } else if (stage === 'closed') {
      const ledger = closedEntry() || {};
      const endedOn = ledger.goneAt ? t('lc.closed.since', { when: displayDate(todayIso(new Date(ledger.goneAt)), lang) })
        : ledger.listedAs === 'closed' && ledger.closedOn ? t('lc.closed.closedOn', { date: displayDate(ledger.closedOn, lang) })
          : ledger.listedAs && ledger.lastReceipt ? t('lc.closed.lastOn', { date: displayDate(ledger.lastReceipt, lang) }) : null;
      list = [
        ordered(),
        fact('received', t('rc.received'), money(received), receivedSub),
        fact('invoiced', t('rc.invoiced'), money(order.invoiced)),
        fact('ended', t('pd.fact.ended'), endedText(ledger), endedOn),
      ];
    } else {
      list = [
        fact('ordered', t('pd.ordered'), money(record?.amount ?? draftTotal(draft() || { lines: [] }))),
        fact('sent', t('pd.sentOn'), record?.sentAt ? whenText({ ts: record.sentAt, time: true }) : ''),
      ];
    }
    // A PO in another currency than its company's (1.71, Talentia's fkCodeDevise): its currency and amount in it, after
    // its amount (in its company's currency).
    const currency = String(order?.raw?.fkCodeDevise || '').trim();
    if (currency) {
      const inCurrency = order.raw.montantHTDevise !== '' && order.raw.montantHTDevise != null && Number.isFinite(Number(order.raw.montantHTDevise))
        ? `${displayNumber(Number(order.raw.montantHTDevise), lang, 2)} ${currency}` : currency;
      list.splice(1, 0, fact('currency', t('pd.fact.currency'), inCurrency, t('pd.fact.currencySub', { company: order.company || '—' })));
    }
    facts.replaceChildren(...list.filter(Boolean));
  }


  // How a PO Talentia's lists no longer show ended, as far as they said.
  function closedHint(life) {
    const p = life.hint.params;
    // A time PO Boost noted: its day here, not UTC's (1.64.1).
    const day = (ts) => (ts ? displayDate(todayIso(new Date(ts)), lang) : '');
    return t(life.hint.key, { ...p, when: day(p.when), received: displayMoney(p.received, lang), amount: displayMoney(p.amount, lang), missing: displayMoney(p.missing ?? 0, lang), last: p.last ? displayDate(p.last, lang) : '—', by: p.by || '—', closedOn: p.closedOn ? displayDate(p.closedOn, lang) : '—' });
  }

  // What VDoc could not say, and what the user can do about it. Assembled within keepFocus: that moves Connect and Retry,
  // the same buttons each time, out of the notice shown (1.101).
  function renderVdocBox() {
    keepFocus(vdocBox, () => {
      const [status, node] = vdocNotice();
      progress.dataset.status = status;
      vdocBox.replaceChildren(...(node ? [node] : []));
    });
  }

  function vdocNotice() {
    const notice = (status, iconName, text, message, ...buttons) => h('div', { class: `pd-vdoc ${status}` }, icon(iconName, { size: 16 }),
      h('div', { class: 'grow' }, h('div', null, text), message ? h('div', { class: 'muted', style: { fontSize: '12px' } }, message) : null),
      h('div', { class: 'head-actions' }, ...buttons.filter(Boolean)));
    let status = 'none';
    let node = null;
    if (vdoc?.found) status = 'ok';
    else if (vdoc?.status === 'loading') {
      status = 'loading';
      // What VDoc says shows here: a small turning icon until it answers (1.49).
      node = h('div', { class: 'pd-vdoc loading' }, dataWait(t('vd.reading'), { testId: 'po-vdoc-wait' }), h('span', null, t('vd.reading')));
    } else if (vdoc?.status === 'signed_out') {
      status = 'signed_out';
      node = notice('warn', 'lock', t('vd.signedOutShort'), '', connectBtn, retryBtn);
    } else if (vdoc?.status === 'other_user') {
      status = 'other_user';
      node = notice('warn', 'alert', errorText(vdoc), '', ...otherUserButtons(ctx, vdoc, { stale: () => loadVdoc() }));
    } else if (vdoc?.status === 'ok') {
      status = 'not_found';
      // A colleague's PO: VDoc's list holds the orders the user took part in, so looking again will not find it (1.49).
      // Unless a filter set in VDoc's own list hides some, or the list shows only its first rows: then it may (1.99, 1.100).
      const cut = vdoc.filtered ? 'Filtered' : vdoc.paged ? 'Paged' : '';
      const theirs = order?.mine === false && !cut;
      const hint = cut ? `vd.notFound${cut}Hint` : theirs ? (vdoc.invoices ? 'vd.notFoundTheirsInvoicesHint' : 'vd.notFoundTheirsHint') : 'vd.notFoundHint';
      node = notice('info', 'info', t(theirs ? 'vd.notFoundTheirs' : `vd.notFound${cut}`), t(hint),
        ctx.config.vdocOrdersUrl ? linkButton({ href: ctx.config.vdocOrdersUrl, label: t('res.openVdoc') }) : null, theirs ? null : retryBtn);
    } else if (vdoc) {
      status = vdoc.status === 'error' ? 'error' : 'unavailable';
      node = notice('warn', 'alert', t(status === 'error' ? 'vd.error' : 'vd.unavailable'), vdoc.message ? errorText(vdoc) : '', retryBtn);
    }
    return [status, node];
  }

  async function loadVdoc() {
    const mine = ++generation;
    vdoc = { status: 'loading', found: false };
    // Its budget comes from VDoc: where it will show, a small turning icon until VDoc answers (1.49).
    budgetBox.replaceChildren(h('h4', null, t('pd.budget')), h('div', { class: 'muted pd-wait-row' }, dataWait(t('pd.budgetReading'), { testId: 'po-budget-wait' }), h('span', null, t('pd.budgetReading'))));
    budgetBox.hidden = !vdocBudget;
    fitOverview();
    renderProgress();
    const res = await ctx.vdoc.details(order.number, { company: order.company }).catch((err) => ({ status: 'error', found: false, message: err?.message || String(err), i18n: err?.i18n || null }));
    if (mine !== generation || !modal.open) return;
    vdoc = res;
    const budget = res.found ? budgetView(res.doc) : null;
    budgetBox.replaceChildren(h('h4', null, t('pd.budget')), ...(budget ? [budget] : []));
    budgetBox.hidden = !budget || !vdocBudget;
    fitOverview();
    renderProgress();
  }

  function headerBlock() {
    if (order) {
      const address = [raw.adresse1Tiers, raw.adresse2Tiers, raw.adresse3Tiers, [raw.codePostalTiers, raw.villeTiers].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      return block(t('rv.header'), kv([
        // The supplier's and the department's pages (1.66).
        [t('f.supplier'), order.supplierName || order.supplierCode ? h('span', null, entityLink(ctx, {
          kind: 'supplier', code: order.supplierCode || order.supplierName, label: order.supplierName || order.supplierCode, company: order.company,
        }), order.supplierName && order.supplierCode ? ` (${order.supplierCode})` : '') : ''],
        [t('f.address'), address],
        [t('f.department'), order.department ? entityLink(ctx, { kind: 'department', code: order.department, label: order.department, company: order.company }) : ''],
        [t('f.nature'), order.nature],
        [t('f.poDate'), date(order.date)], [t('f.realizationDate'), date(raw.dateRealisation)],
        [t('f.requester'), (raw.fkDemandeur || order.requester || order.createdBy) ? personEl(raw.fkDemandeur || order.requester || order.createdBy) : ''],
        [t('pd.talentiaStatus'), archived ? endedText(order.ledger) : order.statusLabel || order.status],
        [t('f.headerNote'), raw.texteEntete],
      ]));
    }
    const d = draft() || {};
    const named = (v) => (v ? (v.label && v.label !== v.code ? `${v.label} (${v.code})` : v.code) : '');
    return block(t('rv.header'), kv([
      [t('f.supplier'), named(d.supplier)], [t('f.department'), named(d.department)], [t('f.nature'), named(d.nature)],
      [t('f.company'), d.company], [t('f.realizationDate'), d.realizationDate ? displayDate(d.realizationDate, lang) : ''], [t('f.headerNote'), d.headerNote],
    ]));
  }

  function sentBlock() {
    if (!record) return null;
    const lines = draft()?.lines?.length || 0;
    return block(t(record.importedAt ? 'pd.sentWithPoBoostImported' : 'pd.sentWithPoBoost'), kv([
      [t('pd.sentOn'), record.sentAt ? whenText({ ts: record.sentAt, time: true }) : ''],
      [t('pd.linesSent'), lines ? String(lines) : ''],
      [t('pd.record'), record.phase === 'needs_attention' ? t('pd.recordAttention', { reason: t(`reason.${record.reason || 'after_header'}`) }) : t('pd.recordDone')],
    ]), saveTemplateBtn ? h('div', { class: 'vd-actions', style: { marginTop: '12px' } }, saveTemplateBtn) : null);
  }

  // A line's texts share one column, in the order printed on the PO (reference, description), then its item, so the
  // amounts and what is received stay in view beside the progress. In a narrow window, quantity × unit price go there too.
  // Sortable by any column (ui/sort.js); each line keeps its number.
  const linesSort = createSorter('po.lines', {
    n: { type: 'number', first: 'asc', value: (x) => x.n },
    line: { type: 'text', value: (x) => x.l.reference || x.l.description },
    quantity: { type: 'number', value: (x) => x.l.quantity },
    price: { type: 'number', value: (x) => x.l.unitPrice },
    amount: { type: 'number', value: (x) => x.l.amount },
    received: { type: 'number', value: (x) => x.l.receivedAmount },
  }, () => renderLines());
  const linesTable = (lines) => h('div', { class: 'table-scroll pd-lines-wrap' }, h('table', { class: 'table compact pd-lines', 'data-testid': 'po-lines-table' },
    h('thead', null, h('tr', null, linesSort.th('n', '#'), linesSort.th('line', `${t('f.reference')} · ${t('pd.col.lineDescription')} · ${t('f.item')}`, { class: 'pd-line' }),
      linesSort.th('quantity', t('f.quantity'), { class: 'num pd-col-qty' }), linesSort.th('price', t('pd.col.unitPrice'), { class: 'num pd-col-qty' }),
      linesSort.th('amount', t('or.col.amount'), { class: 'num' }), listed ? linesSort.th('received', t('rc.received'), { class: 'num' }) : null)),
    h('tbody', null, ...linesSort.apply(lines.map((l, i) => ({ l, n: i + 1 }))).map(({ l, n }) => {
      const quantity = `${displayNumber(l.quantity, lang)} ${unitName(l.unit, l.quantity, lang)}`.trim();
      return h('tr', null,
        h('td', null, String(n)),
        h('td', { class: 'pd-line' },
          h('div', { class: 'pd-line-ref', title: t('f.reference'), 'data-testid': 'po-line-reference' }, l.reference || '—'),
          l.description ? h('div', { title: t('pd.col.lineDescription') }, l.description) : null,
          h('div', { class: 'pd-line-item', title: t('f.item') }, [l.item || '—', [l.category, l.subcategory].filter(Boolean).join(' › ')].filter(Boolean).join(' · ')),
          h('div', { class: 'pd-line-qty', title: `${t('f.quantity')} × ${t('pd.col.unitPrice')}` }, `${quantity} × ${displayMoney(l.unitPrice, lang)}`)),
        h('td', { class: 'num pd-col-qty' }, quantity),
        h('td', { class: 'num pd-col-qty' }, displayMoney(l.unitPrice, lang)),
        h('td', { class: 'num' }, displayMoney(l.amount, lang)),
        listed ? h('td', { class: 'num' }, displayMoney(l.receivedAmount, lang), pace ? lineMeter(l, pace) : null) : null);
    }))));

  // Talentia's lines, drawn again once the PO's period is known or changes.
  function renderLines() {
    if (!lines || !modal.open) return;
    clear(linesBox).append(linesTable(lines));
  }

  // The user's note on it (1.55) and its shared notes (1.62, ui/po-notes.js): a PO with a number, in Talentia or sent with
  // PO Boost; shared ones for a PO Talentia lists, kept in Talentia once its receipts list holds it (approved).
  // The tabs' buttons, panels and counts (a count said before its tab is drawn waits in `pending`).
  const tabButtons = {};
  const panels = {};
  const countEls = {};
  const pending = {};
  const noteOrder = order?.number ? order : record?.poNumber ? { company: record.draft?.company || record.company || ctx.service.company || '', number: String(record.poNumber) } : null;
  const notesBox = noteOrder ? notesPanel(ctx, noteOrder, {
    listed, shareable: listed && stage !== 'approval',
    onCount: (c) => setCount('notes', c),
  }) : null;
  // Its linked POs (1.70, ui/links.js): a PO with a number, in Talentia's lists or sent with PO Boost.
  linksBox = noteOrder && ctx.links ? linksPanel(ctx, noteOrder, {
    onCount: (n) => {
      setCount('links', n);
      linkedChip.hidden = !n;
      linkedChip.setAttribute('aria-label', n ? tn('lk.count', n) : t('pd.tab.links'));
      linkedChip.replaceChildren(icon('layers', { size: 12 }), h('span', null, n ? tn('lk.count', n) : ''));
    },
    onOpen: (ref) => { modal.close(); ctx.navigate('orders', { stage: 'all', po: ref.number, company: ref.company }); },
  }) : null;
  // Its attributes (1.97, ui/attributes.js), an optional feature.
  attributesBox = noteOrder && attributesOn(ctx) ? attributesPanel(ctx, noteOrder, { onCount: (n) => setCount('attributes', n) }) : null;
  // Its receipts (1.49): an approved PO's, Talentia's list or what PO Boost kept of it.
  receiptsBox = listed && (stage === 'active' || stage === 'closed')
    ? receiptHistory(ctx, order, { units: () => unitsOf(unitLines()), onChanged: (r) => refreshAfterWrite(cancelText(r), { row: r?.row }), invoiced: stage !== 'closed', onCount: (n) => setCount('receipts', n), offered: () => cancelOn, payment: (number) => payBox?.chipOf(number) ?? null }) : null;
  // The tabs (1.62): what each shows, by the PO's stage. Overview: its progress beside what matters most at that stage.
  const overviewSide = stage === 'approval' ? budgetBox : stage === 'record' ? sentBlock() : paceBox?.el || null;
  const overview = h('div', { class: 'pd-grid' }, progress, overviewSide);
  // One column when there is nothing beside the progress (no budget from VDoc while in approval).
  fitOverview = () => overview.classList.toggle('single', !overviewSide || overviewSide.hidden);
  fitOverview();
  // The budget line it is on (1.93, Budgets).
  budgetLine = order && ctx.budgets ? budgetLineBlock(ctx, order) : null;
  ctx.budgets?.addEventListener('change', onBudgets);
  // Its invoices' payment status from VDoc's invoice table (1.98, off until turned on).
  if (order?.number && payOn(ctx, 'payStatus')) payBox = poPaymentsBlock(ctx, order, { onChange: () => receiptsBox?.render() });
  const sections = {
    overview: h('div', { class: 'pd-overview' }, overview, budgetLine?.el, payBox?.el),
    receipts: receiptsBox ? h('div', { class: 'review-block', 'data-testid': 'po-receipts-block' }, receiptsBox.el) : null,
    lines: h('div', { class: 'review-block' }, linesBox),
    notes: notesBox?.el || null,
    // The user's follow-up of it, its chasing and its receipt calendar (1.66, ui/followups.js): a tab of its own, for a PO
    // Talentia lists.
    followup: listed && !closedListed ? followupBlock(ctx, order) : null,
    attributes: attributesBox?.el || null,
    links: linksBox?.el || null,
    files: attachBox ? h('div', { class: 'review-block', id: `pd-attachments-${key.replace(/[^A-Za-z0-9_-]/g, '-')}`, 'data-testid': 'po-attachments-block' }, attachBox.el) : null,
    details: h('div', { class: 'pd-details' }, headerBlock(), stage === 'record' ? null : sentBlock()),
  };
  const TAB_ICONS = { overview: 'activity', receipts: 'truck', followup: 'send', lines: 'list', notes: 'fileText', attributes: 'tag', links: 'layers', files: 'paperclip', details: 'info' };
  // One order whatever the stage (1.83, lib/tab-order.js): a stage leaves out the tabs it does not use, never moves one.
  const tabIds = poTabsOf(stage, (id) => !!sections[id]);
  const uid = key.replace(/[^A-Za-z0-9_-]/g, '-');
  // `focus`: 'attachments' (after a send), or a tab (a page opened again after a refresh, on the tab it showed).
  let current = focus === 'attachments' && tabIds.includes('files') ? 'files' : typeof focus === 'string' && tabIds.includes(focus) ? focus : 'overview';
  // In a narrow window, the tab chosen is brought into the bar's view, with a part of the next one.
  function showTab(tab) {
    if (!tab.isConnected) {
      requestAnimationFrame(() => { if (tab.isConnected) showTab(tab); });
      return;
    }
    const [box, at] = [tabBar.getBoundingClientRect(), tab.getBoundingClientRect()];
    if (at.left < box.left + 48) tabBar.scrollLeft -= box.left + 48 - at.left;
    else if (at.right > box.right - 48) tabBar.scrollLeft += at.right - box.right + 48;
  }
  function select(id, { focusTab = false } = {}) {
    if (!panels[id]) return;
    current = id;
    for (const tid of tabIds) {
      const on = tid === id;
      tabButtons[tid].setAttribute('aria-selected', String(on));
      tabButtons[tid].tabIndex = on ? 0 : -1;
      tabButtons[tid].classList.toggle('on', on);
      panels[tid].hidden = !on;
    }
    if (focusTab) tabButtons[id].focus({ preventScroll: true });
    showTab(tabButtons[id]);
    if (id === 'links') linksBox?.shown();
    if (id === 'attributes') attributesBox?.shown();
  }
  const tabBar = h('div', {
    class: 'pd-tabs', role: 'tablist', 'aria-label': t('pd.tabs'), 'data-testid': 'pd-tabs',
    onkeydown: (e) => {
      const i = tabIds.indexOf(current);
      const next = e.key === 'ArrowRight' ? tabIds[(i + 1) % tabIds.length] : e.key === 'ArrowLeft' ? tabIds[(i - 1 + tabIds.length) % tabIds.length]
        : e.key === 'Home' ? tabIds[0] : e.key === 'End' ? tabIds[tabIds.length - 1] : null;
      if (!next) return;
      e.preventDefault();
      select(next, { focusTab: true });
    },
  }, ...tabIds.map((id) => {
    countEls[id] = h('span', { class: 'pd-tab-count', 'data-testid': `pd-tab-${id}-count`, hidden: true });
    tabButtons[id] = h('button', {
      type: 'button', role: 'tab', class: 'pd-tab', id: `pd-tab-${uid}-${id}`, 'aria-controls': `pd-panel-${uid}-${id}`, 'aria-selected': 'false', tabIndex: -1,
      'data-testid': `pd-tab-${id}`, onclick: () => select(id),
    }, icon(TAB_ICONS[id], { size: 14 }), h('span', null, t(`pd.tab.${id}`)), countEls[id]);
    return tabButtons[id];
  }));
  for (const id of tabIds) {
    const el = sections[id];
    el.dataset.section = id;
    panels[id] = h('div', { class: 'pd-panel', role: 'tabpanel', id: `pd-panel-${uid}-${id}`, 'aria-labelledby': `pd-tab-${uid}-${id}`, 'data-testid': `pd-panel-${id}`, hidden: true }, el);
  }
  // What a tab holds, once known: a number (receipts, lines, files), or the notes' (yours, shared).
  function setCount(id, value) {
    const el = countEls[id];
    if (!el) {
      pending[id] = value;
      return;
    }
    if (id === 'notes') {
      const { mine = 0, shared = null } = value || {};
      const parts = [mine ? icon('lock', { size: 11 }) : null, shared ? h('span', { class: 'pd-tab-shared' }, icon('users', { size: 11 }), String(shared)) : null].filter(Boolean);
      el.replaceChildren(...parts);
      el.hidden = !parts.length;
      el.dataset.mine = String(mine);
      el.dataset.shared = shared == null ? '' : String(shared);
      tabButtons.notes.setAttribute('aria-label', [t('pd.tab.notes'), mine ? t('pd.tab.notesMine') : null, shared ? tn('pd.tab.notesShared', shared) : null].filter(Boolean).join(', '));
      return;
    }
    el.textContent = value == null ? '' : String(value);
    el.hidden = value == null;
  }
  const main = h('div', { class: 'pd-main', 'data-testid': 'po-sections' }, tabBar, ...tabIds.map((id) => panels[id]));
  for (const [id, value] of Object.entries(pending)) setCount(id, value);
  select(current);
  renderLock();
  ctx.lockEvents?.addEventListener('change', onLocks);
  if (stage === 'active' && listed && ctx.lockOf?.(order)) checkLock(false);
  ctx.clock?.addEventListener('tick', onClock);
  // A companion's receipt plan's items for it (1.69, ui/companion.js), drawn again after a refresh.
  const planSlot = h('div', { class: 'pd-plan-slot' });
  function drawPlan() {
    planSlot.replaceChildren(...[stage === 'active' && listed ? planBox(ctx, order) : null].filter(Boolean));
  }
  drawPlan();
  // What a service says of it (1.82, ui/service-po.js): only where a service's manifest declares it. Its receipt plan for
  // this PO and its scoped snapshot open PO Boost's own reviews (ui/service-actions.js), this page closed first.
  const runService = (action, service) => {
    modal.close();
    import('../ui/service-actions.js').then((m) => m.runRequest(ctx, { action, service: service.id, scope: { po: String(order.number), company: order.company || ctx.service.company }, tabId: null })).catch(() => {});
  };
  svcPoBox = (stage === 'active' || stage === 'closed') && listed && order?.number ? servicePoPanel(ctx, order, {
    onReceive: stage === 'active' ? (service) => runService('reviewPlan', service) : null,
    onRefresh: (service) => runService('sendSnapshot', service),
  }) : null;
  // Its Refresh (1.83) reads what the services say of it again too, live.
  if (svcPoBox?.reload && ctx.poRefresh) {
    stopSvcRefresh = ctx.poRefresh.add((o) => (String(o?.number) === String(order.number) && modal.open ? svcPoBox.reload() : null));
  }
  // Closed with PO Boost with an invoice missing (1.77): said at the top of its page.
  const missingBox = h('div');
  if (closedListed) {
    closedWithMissing(order.company || ctx.service.company, order.id).then((e) => {
      if (!e || !modal.open) return;
      missingBox.replaceChildren(h('div', { class: 'banner warn', 'data-testid': 'po-closed-missing' }, icon('alert'),
        h('div', { class: 'grow' }, t('cl.closedMissing', { date: e.closedOn ? displayDate(e.closedOn, lang) : displayDate(todayIso(new Date(e.at)), lang), missing: displayMoney(e.notInvoiced, lang) }))));
    }).catch(() => {});
  }
  // Received automatically by Talentia when invoiced (1.78): said once, with what it means.
  const autoNote = order && autoReceived(order) ? h('div', { class: 'banner info pd-auto', 'data-testid': 'po-auto-note' }, icon('zap'),
    h('div', { class: 'grow' }, h('b', null, t('auto.short')), ' ', t('auto.help'), ' ', guideLink('auto', { dialog: true }))) : null;
  modal.setContent(h('div', { class: 'pd', 'data-stage': stage }, updatingLine, doneLine, refreshLine, saved?.el || null, head, autoNote, lockBox, missingBox, planSlot, svcPoBox?.el || null, facts, renewNote, ownerBox?.el || null, main));
  footer = [
    onUseAgain ? h('button', { type: 'button', class: 'btn', 'data-testid': 'po-details-use', onclick: () => { modal.close(); onUseAgain(); } }, icon('copy', { size: 16 }), t('or.useAgain')) : null,
    onRenew && stage !== 'approval' && stage !== 'record' ? h('button', { type: 'button', class: 'btn', 'data-testid': 'po-details-renew', title: t('rn.renewTipShort'), onclick: () => { modal.close(); onRenew(); } }, icon('calendar', { size: 16 }), t('rn.renew')) : null,
    // Close it in Talentia ("Solder", 1.72): irreversible; read and confirmed first (ui/close-po.js).
    !archived && closeOffered(order) ? h('button', {
      type: 'button', class: 'btn ghost danger', 'data-testid': 'po-solder', title: t('cl.buttonTip'),
      onclick: () => {
        if (ctx.service.state.status !== 'connected') {
          toast(t('cl.signedOut'), 'info');
          return;
        }
        closePoDialog(ctx, order, {
          onHistory: () => select('receipts', { focusTab: true }),
          // Read again and drawn again (1.77): closed, its page opens as Talentia lists it (on Linked POs when asked).
          saysClosed: true,
          onClosed: (r, text) => refreshAfterWrite(() => text || '', { row: r?.row, focus: () => (linkAfter ? 'links' : null) }),
          onLink: () => { linkAfter = true; },
        });
      },
    }, icon('lock', { size: 16 }), t('cl.button')) : null,
    // Done, never "Close" (1.77): the page offers Close PO… too.
    h('button', { type: 'button', class: 'btn primary', 'data-testid': 'po-details-close', onclick: () => modal.close() }, t('g.done')),
  ].filter(Boolean);
  modal.setFooter(footer);
  barReady = true;
  drawRefreshBtn();
  renderProgress();
  if (notice) showDone(notice);
  // Asked to receive it (1.77): its Receive, as its button opens it; otherwise its page says why it is not to receive.
  if (receive && receiveBtn && receivable(order)) setTimeout(() => { if (modal.open) openReceive(); }, 0);

  // The last receipt's quantities, when PO Boost booked it.
  const readLastBooked = () => {
    if (!order) return null;
    bookedPending = true;
    return lastQuantities(order.company || ctx.service.company, order.id).then((q) => { lastBooked = q; }).catch(() => {}).finally(() => {
      bookedPending = false;
      if (modal.open && factsLife) renderFacts(factsLife);
    });
  };
  if (listed) readLastBooked();

  if (listed) {
    // As read last in this page (1.66, TalentiaService.cachedDetail): shown at once, while they are read again.
    const known = ctx.service.cachedDetail?.('lines', order);
    if (known?.lines) {
      lines = known.lines;
      setCount('lines', lines.length);
      renderLines();
      if (factsLife) renderFacts(factsLife);
    }
    linesRead.finally(() => {
      linesPending = false;
      if (!modal.open) return;
      renderVdocBox();
      // Units or not, the waiting icons go.
      if (factsLife) renderFacts(factsLife);
    }).catch(() => {});
    linesRead.then(({ lines: read, totalOffered: total, cancelOffered }) => {
      if (!modal.open) return;
      if ((cancelOffered ?? null) !== cancelOn) {
        cancelOn = cancelOffered ?? null;
        receiptsBox?.render();
      }
      // What Talentia's row menu offers now (1.77): Receive's menu follows it.
      if (!!total !== totalOn) {
        totalOn = !!total;
        renderProgress();
      }
      if (!read) {
        clear(linesBox).append(h('div', { class: 'muted', 'data-testid': 'po-lines-none' }, t('pd.noLines')));
        return;
      }
      lines = read;
      ctx.rememberUnits?.(order, read);
      setCount('lines', read.length);
      renderLines();
      ctx.budgets?.keepLines(order, read).catch(() => {});
      receiptsBox?.render();
      // The finally above ran first (it was attached first): draw the facts again, now with the lines.
      if (factsLife) renderFacts(factsLife);
    }).catch((err) => {
      if (modal.open) clear(linesBox).append(h('div', { class: 'banner warn', style: { marginBottom: 0 } }, icon('alert'), h('div', { class: 'grow' }, errorText(err))));
    });
  } else if (archived && !draft()) {
    clear(linesBox).append(h('div', { class: 'muted', 'data-testid': 'po-lines-none' }, t('pd.archivedNoLines')));
  } else {
    const code = (v) => v?.code || '';
    setCount('lines', (draft()?.lines || []).length);
    clear(linesBox).append(linesTable((draft()?.lines || []).map((l) => ({
      item: l.item?.label || code(l.item), category: code(l.category), subcategory: code(l.subcategory), reference: lineReference(l, draft()),
      description: l.description,
      quantity: l.quantity, unit: code(l.unit), unitPrice: l.unitPrice, amount: lineTotal(l.quantity, l.unitPrice),
    }))));
  }
  if (inVdoc) {
    ctx.vdoc.addEventListener('change', onVdocChange);
    loadVdoc();
  }
  return modal;
}
