// The review of a receipt plan (1.74, lib/receipt-review.js, docs/companion.md): every item of the plan checked against
// Talentia's lines read now, by PO then by line, nothing entered until the user confirms. Step 1: ready lines ticked with
// the plan's quantity, lines to check shown unticked, blocked lines never tickable (why, what to do); quantities lowered
// (with a reason), never raised; the items not to receive now. "Receive N lines…" lists the receipts once more; then
// step 2 enters them one PO at a time, as any receipt (lib/talentia/receipt.js receive()), each checked on Talentia's
// list; the first one not confirmed stops the others. Nothing is ever sent again by itself. The results (days only) go to
// the plan's service (1.75) when the user keeps "Send results to {service}" ticked, through its tab (ui/service-actions.js);
// else they wait in this browser's outbox until sent. Copy summary, Export.
import { guideLink } from './guide-link.js';
import { pickList } from './list-field.js';
import { h, icon } from './dom.js';
import { openModal, confirmDialog, toast, busyClick, copyText } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayNumber, displayMoney, todayIso } from '../lib/format.js';
import { poKey } from '../lib/po-key.js';
import { inPlanMonth } from '../lib/companion-plan.js';
import { poDays } from '../lib/companion-days.js';
import {
  buildReview, scopePlan, planExplicit, checkQuantity, lowered, stepped, totalsOf, receiptsOf, leftAfter, lineOverflows, quantityText, summaryText, summaryCounts, enterReceipts,
  LOWER_REASONS, DEFAULT_LOWER_REASON,
} from '../lib/receipt-review.js';
import { allows } from '../lib/services.js';
import { serviceById } from '../lib/service-state.js';
import { afterReview, resultSummary, reportResult, offerStep, problemText, planKey, reachBox, sendEntries, readPlanLive, forgetClosedPeriod } from './service-actions.js';
import { reachProblem, confirmedManifest } from '../lib/service-client.js';
import { sameScope, takesAutoReceipt } from '../lib/service-protocol.js';
import { askReasonOf } from '../lib/org-config.js';
import { receiptJournal, unconfirmedReceipt } from '../lib/receipts.js';
import { planNow, planServiceOf, planServiceName, planNames, planNeedsService, pickService, reasonText, monthName, importPlanFile, notFoundParts } from './companion.js';
import * as store from '../lib/store.js';
import { nameOfLogin } from './people.js';
import { saveTables } from './exports.js';
import { lockConfirm } from './total-receipt.js';
import { neverReceived } from '../lib/total-receipt.js';
import { receiptPlan, unitsOfLines } from '../lib/receipt-plan.js';
import { workedOutNumber, unitName } from '../lib/po-rates.js';

let current = null;

// Opens the review of the plan in use. `orders()`: Talentia's lists as read now (the usual ones and the full list's);
// `onDone()` once something may have been entered; `onWithout()`: this month's receipts without the plan (Receive this
// month's own screen), offered when given. `live` (1.75): the plan read through its service's tab ({ tabId, request }:
// the page's offer, told the result).
export function openPlanReview(ctx, { orders, onDone = null, onWithout = null, live = null, whose = null } = {}) {
  if (current?.open) return current;
  // The plan reviewed: read again in place when the user asks (1.79.1, Refresh the plan).
  let plan = planNow(ctx);
  if (!plan) {
    toast(t('rpr.noPlan'), 'info', 6000);
    return null;
  }
  // A plan read live is reviewed only when the plan kept is that service's (1.75.2): never another's under its name.
  if (live && (plan.service !== live.service?.id || !sameScope(plan.scope, live.scope))) {
    toast(t('svc.err.planOther', { service: planServiceName(ctx, live.service) }), 'bad', 10000);
    if (live.request) reportResult(live.request, 'failed', '');
    return null;
  }
  // A plan whose service is not known (kept before 1.75.1, or its service gone): asked first, never guessed (1.75.2).
  if (!live && planNeedsService(ctx, plan)) {
    const asked = planKey(plan);
    pickService(ctx, 'receivePlan', { title: t('svc.pick.plan'), always: true, none: true }).then(async (picked) => {
      if (picked === null) return;
      // The plan kept now, read again (1.76): a newer one (another tab, a service's page) meanwhile is never overwritten
      // with this copy; the review then opens on what is kept.
      const now = await store.get(store.KEYS.companionPlan, null).catch(() => null);
      if (planKey(now) !== asked) {
        ctx.companionPlan = now;
        ctx.planEvents?.dispatchEvent(new Event('change'));
        toast(t('svc.pick.changed'), 'info', 8000);
        return;
      }
      const next = { ...now, service: picked ? picked.id : '' };
      ctx.planEtags = {};
      ctx.companionPlan = next;
      await store.set(store.KEYS.companionPlan, next).catch(() => {});
      ctx.planEvents?.dispatchEvent(new Event('change'));
      openPlanReview(ctx, { orders, onDone, onWithout, whose });
    });
    return null;
  }
  const lang = getLanguage();
  // The service of this review (1.75.1): the one whose tab offered it (`live.service`, the plan's too), else the plan's
  // own (none for a plan of none: its results go nowhere); its name, whether names show and where results go.
  const planService = live?.service || planServiceOf(ctx, plan);
  const service = planServiceName(ctx, planService);
  const month = monthName(plan.month, lang);
  // Whether a lowered quantity asks why (1.76: the organization's `receipts.askReason`; otherwise lowering is routine and
  // its results say `partial`).
  const askReason = askReasonOf(ctx.config?.org);
  // Its scope, in the title (1.76): a person ("Receive for Alex DURAND · December 2026"), a PO, a PO line.
  const titleOf = (key2 = false) => {
    const sc = plan.scope || {};
    if (sc.personId && plan.scopeLabel) return t(key2 ? 'rpr.titleFor2' : 'rpr.titleFor', { name: plan.scopeLabel, month });
    if (sc.po && sc.line) return t(key2 ? 'rpr.titleLine2' : 'rpr.titleLine', { po: sc.po, line: sc.line, month });
    if (sc.po) return t(key2 ? 'rpr.titlePo2' : 'rpr.titlePo', { po: sc.po, month });
    return t(key2 ? 'rpr.title2' : 'rpr.title', { month });
  };
  const qty = (n) => displayNumber(n, lang);
  // Whose POs are offered (1.86, lib/receipt-review.js scopePlan): Purchase orders' view (`whose`: { scope, covering,
  // marks }, each read when needed); a plan asked for someone or a PO offers its POs whatever the view.
  const scopeOpts = () => ({
    scope: whose?.scope?.() || 'all', covering: whose?.covering?.() || [], marks: whose?.marks?.() || null, explicit: planExplicit(plan),
  });
  let closed = false;
  let entering = false;
  let run = 0;
  let sendOpts = () => ({ send: false, blocked: false });
  // The plan's service when it takes results (sendReceipts) through its site (lib/service-state.js): not in the demo, nor a
  // 1.69 companion's (files only).
  const sendsTo = () => { const s = planService; return s && allows(s, 'sendReceipts') && serviceById(ctx.config?.org, s.id) ? s : null; };
  let told = false;
  // Whether the plan's service takes POs received automatically (1.79: its confirmed manifest lists "autoReceipt").
  let autoTaken = false;
  const tell = (status, summary = '') => { if (!told && live?.request) { told = true; reportResult(live.request, status, summary); } };
  // What PO Boost does for the offer that opened this review (1.82: reading, the review, sending), until it is told.
  const step = (name, done = null, total = null) => { if (!told && live?.request) offerStep(live.request, name, done, total); };
  const m = openModal({ title: titleOf(), size: 'xl', testId: 'review-dialog', help: guideLink('review', { dialog: true }), onClose: () => { closed = true; current = null; reachNow?.dispose(); tell('cancelled'); forgetClosedPeriod(ctx).catch(() => {}); } });
  current = m;
  const makeHead = () => h('div', { class: 'rv-head' },
    h('div', { class: 'grow' }, h('p', { class: 'rv-lead', 'data-testid': 'rv-lead' }, t('rpr.lead'))),
    h('div', { class: 'rv-source', 'data-testid': 'rv-source' },
      h('div', null, t('rpr.from', { service, file: plan.name || '—', at: String(plan.generatedAt).replace('T', ' ').slice(0, 16) })),
      plan.override?.closedPeriod ? null : h('div', null, t('rpr.by', { month, day: plan.closesOn && plan.closesOn < plan.endsOn ? plan.closesOn : plan.endsOn }))));
  let head = makeHead();
  // A month its service says is closed, received anyway (1.90, "Continue anyway"): said at every step, reviewing and
  // sending; Talentia may still refuse the receipts (said as it does, never sent again).
  const closedWarning = () => (plan.override?.closedPeriod
    ? h('div', { class: 'banner warn', role: 'note', 'data-testid': 'rv-closed-warning' }, icon('alert'), h('div', { class: 'grow' }, t('svc.closed.warning', { date: plan.override.closedOn })))
    : null);

  // ----- reading: each PO of an approved item, one at a time (its lines from Talentia's view: nothing locked)
  const reads = new Map();
  let listed = orders?.() || [];
  const reading = h('div', { class: 'rd-opening', 'data-testid': 'rv-reading', role: 'status' }, h('span', { class: 'spinner sm' }), h('span'));
  m.setContent(h('div', { class: 'rv' }, head, closedWarning(), reading));
  m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'rv-cancel', onclick: () => m.close() }, t('g.cancel'))]);
  async function readAll() {
    // A plan applied while this one reads starts another run: this one stops.
    const mine = (run += 1);
    const stale = () => closed || mine !== run;
    if (ctx.service.state.status !== 'connected') {
      reading.replaceChildren(icon('info', { size: 14 }), h('span', null, t('rpr.signedOut')));
      return;
    }
    const keys = new Map();
    // Other people's POs left out under Mine (1.86): not read.
    const left = new Set(scopePlan(plan, { orders: listed, ...scopeOpts() }).others);
    for (const it of plan.items) {
      if (it.status !== 'approved' || left.has(it)) continue;
      const key = poKey(it.company, it.poNumber);
      const order = listed.find((o) => poKey(o.company, o.number) === key && o.source === 'reception' && String(o.status) === '2');
      if (order && !keys.has(key)) keys.set(key, order);
    }
    let n = 0;
    for (const [key, order] of keys) {
      if (stale()) return;
      n += 1;
      reading.lastChild.textContent = t('rpr.reading', { n, total: keys.size, po: order.number });
      // Its service's page told PO Boost still works on its offer (1.82).
      step('reading', n - 1, keys.size);
      const read = {};
      try {
        const [lines, pending] = await Promise.all([ctx.service.orderLines(order, { receiptPage: true }), unconfirmedReceipt(order.company || ctx.service.company, order.id).catch(() => null)]);
        read.lines = lines.lines || [];
        // Its row menu offers "Réception avec blocage" (1.77): it may be locked after this receipt (1.77.1).
        read.finalOffered = !!lines.finalOffered;
        if (!read.lines.length) throw new Error(t('err.receiptNoLines', { po: order.number }));
        read.pending = pending;
        read.locked = !!ctx.lockOf?.(order);
        read.thisMonth = await thisMonthOf(order, read.lines);
      } catch (err) {
        Object.assign(read, { error: true, errorText: errorText(err) });
      }
      if (stale()) return;
      reads.set(key, read);
    }
    if (sendsTo()) autoTaken = takesAutoReceipt((await confirmedManifest(sendsTo()).catch(() => null))?.manifest);
    if (!stale()) {
      step('review');
      review();
    }
  }

  // ----- the plan read again (1.79.1): from its service, through its tab, or a newer file; then reviewed again in place.

  // The plan's service when the plan can be read from it (its tab), else null (a file's plan, or the demo's).
  const planLive = () => { const s = planService; return s && !s.files && plan.service === s.id && allows(s, 'receivePlan') && serviceById(ctx.config?.org, s.id) ? s : null; };
  const reachSlot = h('div', { class: 'rv-refresh-reach', 'data-testid': 'rv-refresh-reach' });
  let reachNow = null;
  // While receipts are confirmed or entered (or a report sent), a plan read late waits: it never replaces the results.
  let locked = false;
  let held = null;
  function lock() {
    locked = true;
    reachNow?.dispose();
    reachNow = null;
    reachSlot.replaceChildren();
  }
  function unlock() {
    locked = false;
    const next = held;
    held = null;
    applyPlan(next);
  }
  function applyPlan(next) {
    if (!next || closed) return;
    if (locked) {
      held = next;
      return;
    }
    reachNow?.dispose();
    reachNow = null;
    if (next.service !== plan.service || next.month !== plan.month) {
      // Another service's or month's plan (a file): its own review, opened anew.
      m.close();
      openPlanReview(ctx, { orders, onDone, onWithout, whose });
      return;
    }
    plan = next;
    listed = orders?.() || [];
    reads.clear();
    reachSlot.replaceChildren();
    head = makeHead();
    m.setTitle(titleOf());
    m.setContent(h('div', { class: 'rv' }, head, closedWarning(), reading));
    m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'rv-cancel', onclick: () => m.close() }, t('g.cancel'))]);
    toast(t('rpr.refreshed'), 'ok', 4000);
    readAll();
  }
  async function refreshLive(svc) {
    const out = await readPlanLive(ctx, svc, plan, { tabId: live?.tabId ?? null }).catch((err) => ({ problem: { key: 'svc.err.other', params: { status: err?.message || '' } } }));
    if (out.plan) {
      applyPlan(out.plan);
      return null;
    }
    return out;
  }
  // "Refresh the plan" (its service's), or "Import a newer plan file…" (a file's plan).
  function refreshButton(testId) {
    const svc = planLive();
    if (!svc) {
      const input = h('input', {
        type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': `${testId}-file`,
        onchange: async () => {
          const f = input.files?.[0];
          input.value = '';
          const next = f ? await importPlanFile(ctx, f) : null;
          if (next) applyPlan(next);
        },
      });
      return h('span', { class: 'rv-refresh' }, input, h('button', { type: 'button', class: 'btn sm', 'data-testid': testId, 'data-kind': 'file', title: t('cpl.importTip', { name: planServiceName(ctx) }), onclick: () => input.click() },
        icon('upload', { size: 14 }), t('rpr.refreshFile')));
    }
    return h('button', {
      type: 'button', class: 'btn sm', 'data-testid': testId, 'data-kind': 'live',
      onclick: busyClick(async () => {
        const out = await refreshLive(svc);
        if (!out) return;
        if (reachProblem(out.problem)) {
          // Its tab not reached: Open {service}, and read again by itself once it is.
          reachNow?.dispose();
          reachNow = reachBox(svc, out.problem, { testId: 'rv-refresh-reach-box', retry: async () => (await refreshLive(svc))?.problem || null });
          reachSlot.replaceChildren(reachNow.el);
          return;
        }
        toast(problemText(svc, out.problem, out.answer), 'bad', 10000);
      }),
    }, icon('refresh', { size: 14 }), t('rpr.refresh'));
  }

  // A receipt already entered in the plan's month (Talentia's list says its day and who), with its days when its history
  // tells (a read, in a window of its own).
  async function thisMonthOf(order, lines) {
    const day = String(order.raw?.dateReception || '').slice(0, 10);
    if (!(Number(order.received) > 0) || day.slice(0, 7) !== plan.month) return null;
    const by = String(order.raw?.receptionBy || '');
    let days = null;
    try {
      const history = await ctx.service.orderHistory(order);
      const amount = (history?.receipts || []).filter((r) => String(r.day).slice(0, 7) === plan.month).reduce((s, r) => s + (Number(r.amount) || 0), 0);
      if (amount > 0) days = poDays(lines).toDays(amount).days;
    } catch { /* said without its days */ }
    return { day, by: by ? nameOfLogin(by) || by : '—', days };
  }

  readAll();

  // ----- step 1: the review

  function review() {
    const r = buildReview(plan, { orders: listed, reads, today: todayIso(), names: planNames(ctx, planService), ...scopeOpts() });
    const state = new Map();
    for (const g of r.groups) {
      // Someone else's PO (1.86: a covered colleague's, anyone's): shown unticked, ticked only by the user.
      const own = !g.whose || g.whose.kind === 'own';
      for (const row of g.rows) state.set(row, { ticked: own && row.state === 'ready', value: row.value, text: row.value == null ? '' : qty(row.value), error: null, reason: DEFAULT_LOWER_REASON });
    }
    const showPeople = r.groups.some((g) => g.rows.some((row) => row.people.length));
    const totals = h('span', { class: 'rv-totals', 'data-testid': 'rv-totals', 'aria-live': 'polite' });
    // The main button (1.79.1): Receive the lines ticked; with none ticked and the blocked lines to report, Report them;
    // nothing to receive, on POs Talentia receives by itself, Tell the service (1.79); nothing to do at all: Close.
    let mode = 'receive';
    const go = h('button', {
      type: 'button', class: 'btn primary', 'data-testid': 'rv-receive',
      onclick: () => (mode === 'receive' ? confirmAndEnter() : mode === 'report' ? reportBlocked(r) : mode === 'tell' ? tellAuto(autoRows) : null),
    }, icon('truck', { size: 16 }), h('span'));
    const cancel = h('button', { type: 'button', class: 'btn', 'data-testid': 'rv-cancel', autofocus: true, onclick: () => m.close() }, t('g.cancel'));
    const without = onWithout ? h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'rv-without', onclick: () => { m.close(); onWithout(); } }, t('rpr.without')) : null;
    // "Send results to {service}" (1.75): ticked unless the user unticks it; "Report blocked lines" only when asked.
    const sendTo = sendsTo();
    const sendBox = h('input', { type: 'checkbox', checked: true, 'data-testid': 'rv-send' });
    const blockedBox = h('input', { type: 'checkbox', 'data-testid': 'rv-report-blocked', onchange: () => paint() });
    const outboxNote = sendTo ? h('div', { class: 'rv-next', 'data-testid': 'rv-send-next' },
      h('label', { class: 'check' }, sendBox, h('span', null, t('svc.r.send', { service })), ),
      r.counts.blocked ? h('label', { class: 'check muted' }, blockedBox, h('span', null, t('svc.r.blocked'))) : null) : null;
    sendOpts = () => ({ send: !!sendTo && sendBox.checked, blocked: !!sendTo && blockedBox.checked });
    // Nothing to receive but items on POs Talentia receives by itself (1.79): the main button tells the service so,
    // entering nothing in Talentia (else the service would keep offering those days).
    const autoRows = r.groups.flatMap((g) => g.rows).filter((row) => row.state === 'blocked' && row.reasons.some((x) => x.key === 'rpr.b.auto'));
    const tellOnly = !!sendTo && autoTaken && autoRows.length > 0 && !r.groups.some((g) => g.rows.some((row) => row.state !== 'blocked'));
    const groupBoxes = new Map();
    // The POs locked after this receipt (1.77.1: Talentia's "Réception avec blocage"), each group's note and its rows'
    // painters.
    const finals = new Set();
    const finalNotes = new Map();
    const rowPainters = new Map();
    const rowGroup = new Map(r.groups.flatMap((g) => g.rows.map((row) => [row, g])));

    const selected = () => [...state].filter(([row, s]) => s.ticked && row.state !== 'blocked').map(([row, s]) => ({ row, value: s.value, reason: lowered(row, s.value) ? (askReason ? s.reason : DEFAULT_LOWER_REASON) : null }));
    // People's shares of one Talentia line (1.76.1): together never more than the line has left.
    const sumNotes = new Map();
    let overflowing = [];
    const problems = () => [...state].some(([row, s]) => s.ticked && s.error) || overflowing.length > 0;
    function paint() {
      const sel = selected();
      overflowing = lineOverflows(sel);
      const over = new Map(overflowing.flatMap((e) => e.rows.map((row) => [row, e])));
      for (const [row, el] of sumNotes) {
        const e = over.get(row);
        el.replaceChildren(...(e ? [icon('alert', { size: 12 }), t('rpr.q.lineSum', { left: qty(e.left) })] : []));
      }
      const tot = totalsOf(sel);
      const parts = [tn('rpr.t.pos', tot.pos), tn('rpr.t.lines', tot.lines), tn('rpr.unit.day', tot.days, { qty: qty(tot.days) }),
        tot.months ? tn('rpr.unit.month', tot.months, { qty: qty(tot.months) }) : null, tot.deliverables ? tn('rpr.t.deliverables', tot.deliverables) : null,
        t('rpr.t.dated', { date: todayIso() })].filter(Boolean);
      totals.replaceChildren(h('span', null, t('rpr.t.selected')), ' ', h('b', null, parts.slice(0, -1).join(' · ')), ` · ${parts.at(-1)}`);
      const tickable = r.groups.some((g) => g.rows.some((row) => row.state !== 'blocked'));
      const reporting = !!sendTo && blockedBox.checked && r.counts.blocked > 0;
      mode = sel.length ? 'receive' : reporting ? 'report' : tickable ? 'receive' : tellOnly ? 'tell' : 'close';
      const look = {
        receive: ['rv-receive', 'truck', tot.lines ? tn('rpr.receive', tot.lines) : t('rpr.receiveNone')],
        report: ['rv-report', 'send', tn('rpr.report', r.counts.blocked)],
        tell: ['rv-tell', 'send', t('svc.r.tell', { service })],
        close: ['rv-receive', 'truck', t('rpr.receiveNone')],
      }[mode];
      go.dataset.testid = look[0];
      go.replaceChildren(icon(look[1], { size: 16 }), h('span', null, look[2]));
      totals.hidden = !tickable;
      // Nothing to do: one button, Close (Cancel's place, as the way out it is), never a disabled Receive.
      go.hidden = mode === 'close';
      cancel.className = mode === 'close' ? 'btn primary' : 'btn';
      cancel.dataset.mode = mode === 'close' ? 'close' : 'cancel';
      cancel.textContent = mode === 'close' ? t('g.close') : t('g.cancel');
      paintFinals(sel);
      go.disabled = entering || (mode === 'receive' && (!tot.lines || problems()));
      for (const [g, box] of groupBoxes) {
        const tickable = g.rows.filter((row) => row.state !== 'blocked');
        const on = tickable.filter((row) => state.get(row).ticked).length;
        box.checked = !!tickable.length && on === tickable.length;
        box.indeterminate = on > 0 && on < tickable.length;
        box.disabled = !tickable.length;
      }
    }

    const chips = h('div', { class: 'rv-chips', 'data-testid': 'rv-chips' },
      chip('ready', 'ok', 'checkCircle', `${tn('rpr.c.ready', r.counts.ready)} · ${tn('rpr.unit.day', r.counts.readyDays, { qty: qty(r.counts.readyDays) })}`),
      r.counts.check ? chip('check', 'warn', 'alert', tn('rpr.c.check', r.counts.check)) : null,
      r.counts.blocked ? chip('blocked', 'bad', 'x', tn('rpr.c.blocked', r.counts.blocked)) : null,
      r.counts.waiting ? chip('waiting', 'muted', 'clock', tn('rpr.c.waiting', r.counts.waiting)) : null,
      r.counts.attention ? chip('attention', 'muted', 'alert', tn('rpr.c.attention', r.counts.attention)) : null,
      r.counts.notFound ? chip('notFound', 'muted', 'search', tn('rpr.c.notFound', r.counts.notFound)) : null,
      r.counts.notMine ? chip('not-mine', 'caution', 'users', tn('rpr.c.notMine', r.counts.notMine)) : null);
    // Other people's POs shown (1.86): said once, above them; never ticked unless the user ticks them.
    const notMineBanner = r.counts.notMine ? h('div', { class: 'banner caution', 'data-testid': 'rv-not-mine' }, icon('users'),
      h('div', { class: 'grow' }, tn('rpr.notMineBanner', r.counts.notMine))) : null;

    const groups = r.groups.map((g) => groupBox(g));
    const notNow = notNowBox(r);
    // No line ready (1.79.1): the plan read again in place, one click away.
    const refreshBanner = r.counts.ready === 0 && r.groups.length ? h('div', { class: 'banner warn', 'data-testid': 'rv-refresh-banner' }, icon('alert'),
      h('div', { class: 'grow' }, t('rpr.refreshBanner')), refreshButton('rv-refresh')) : null;
    m.setContent(h('div', { class: 'rv', 'data-testid': 'rv-review' }, head, closedWarning(), refreshBanner, reachSlot,
      h('div', { class: 'banner info', 'data-testid': 'rv-intro' }, icon('info'), h('div', { class: 'grow' }, t('rpr.intro', { service }))),
      chips, notMineBanner, ...groups,
      r.groups.length ? null : h('p', { class: 'muted', 'data-testid': 'rv-nothing' }, t('rpr.nothing')),
      notNow));
    m.setFooter([outboxNote, totals, without, cancel, go].filter(Boolean));
    paint();
    // Cancel first: nothing is entered by a key pressed by mistake.
    cancel.focus();

    // What locking each PO after this receipt releases, over all its lines (1.77.1).
    const releasedOf = (g, rec) => {
      const read = reads.get(g.key) || {};
      const plan = rec?.plan || receiptPlan(g.order, read.lines || []);
      const never = neverReceived({ order: g.order, plan, taken: rec?.taken || [], units: unitsOfLines(read.lines || []) });
      return { text: never.qty != null ? `${workedOutNumber(never.qty, lang)} ${unitName(never.unit, never.qty, lang)} / ${displayMoney(never.amount, lang)}` : displayMoney(never.amount, lang), pct: never.pct };
    };
    function paintFinals(sel) {
      const receipts = receiptsOf(r, sel, reads, finals);
      for (const [g, note] of finalNotes) {
        if (!finals.has(g)) {
          note.replaceChildren();
          note.hidden = true;
          continue;
        }
        const never = releasedOf(g, receipts.find((x) => x.group === g));
        note.hidden = false;
        note.replaceChildren(icon('alert', { size: 14 }), h('div', { class: 'grow', 'data-testid': 'rv-block-never' }, t('blk.note', { never: never.text, pct: never.pct })));
      }
    }

    function groupBox(g) {
      const o = g.order;
      const all = h('input', {
        type: 'checkbox', 'data-testid': 'rv-po-check', 'aria-label': t('rpr.poAll', { po: g.number }),
        onchange: (e) => {
          for (const row of g.rows) if (row.state !== 'blocked') state.get(row).ticked = e.target.checked;
          for (const el of box.querySelectorAll('[data-testid="rv-line-check"]')) if (!el.disabled) el.checked = e.target.checked;
          paint();
        },
      });
      groupBoxes.set(g, all);
      const amounts = g.ordered != null ? t('rpr.poDays', { ordered: qty(g.ordered), received: g.received != null ? qty(g.received) : '—' }) : tn('rpr.lines', g.rows.length);
      // Lock after this receipt (1.77.1): only when Talentia's own menu for the PO offers it, something to tick; unticked.
      const canLock = !!reads.get(g.key)?.finalOffered && g.rows.some((row) => row.state !== 'blocked');
      const helpId = `rv-block-help-${g.key}`.replace(/[^A-Za-z0-9_-]/g, '_');
      const lockBox = canLock ? h('input', {
        type: 'checkbox', 'data-testid': 'rv-block', 'aria-describedby': helpId,
        onchange: (e) => {
          if (e.target.checked) finals.add(g);
          else finals.delete(g);
          box.dataset.locked = String(e.target.checked);
          for (const row of g.rows) rowPainters.get(row)?.();
          paint();
        },
      }) : null;
      const lockNote = h('div', { class: 'banner warn rv-block-note', 'data-testid': 'rv-block-note', role: 'status', hidden: true });
      finalNotes.set(g, lockNote);
      const kind = g.whose?.kind || 'own';
      const box = h('section', {
        class: `rv-po card${kind !== 'own' ? ' not-mine' : ''}`, 'data-testid': 'rv-po', 'data-po': g.number, 'data-company': g.company, 'data-locked': 'false', 'data-whose': kind,
      },
        h('div', { class: 'rv-po-head' }, h('label', { class: 'rv-check' }, all),
          h('b', { class: 'mono rv-po-no' }, g.number), h('b', null, o?.description || ''),
          whoseTag(g),
          h('span', { class: 'muted' }, [o?.supplierName || o?.supplierCode, g.company].filter(Boolean).join(' · ')),
          h('span', { class: 'grow' }), h('span', { class: 'muted' }, amounts)),
        canLock ? h('div', { class: 'rv-block', 'data-testid': 'rv-block-option' },
          h('label', { class: 'pref-check' }, lockBox, h('span', null, h('b', null, t('blk.label')))),
          h('div', { class: 'help', id: helpId }, t('blk.help'))) : null,
        lockNote,
        h('div', { class: 'table-wrap' }, h('table', { class: 'table rv-table' },
          h('thead', null, h('tr', null,
            h('th', null, h('span', { class: 'sr-only' }, t('rpr.col.tick'))), h('th', null, t('rpr.col.line')),
            showPeople ? h('th', null, t('rpr.col.person')) : null,
            h('th', { class: 'num' }, t('rpr.col.validated')), h('th', { class: 'num' }, t('rpr.col.received')), h('th', { class: 'num' }, t('rpr.col.now')),
            h('th', { class: 'num' }, t('rpr.col.left')), h('th', null, t('rpr.col.checks')))),
          h('tbody', null, ...g.rows.map((row) => lineRow(row))))));
      return box;
    }

    function lineRow(row) {
      const s = state.get(row);
      const it = row.item;
      const label = row.line?.description || it.lineLabel || t('rpr.lineId', { id: it.lineId || '—' });
      const blocked = row.state === 'blocked';
      const lineNo = row.index >= 0 ? row.index + 1 : null;
      const unitLabel = row.line ? (row.line.unit ? t('rpr.unitCode', { unit: t(`rpr.unitName.${it.unit}`), code: row.line.unit }) : t(`rpr.unitName.${it.unit}`)) : '';
      const tick = h('input', {
        type: 'checkbox', checked: s.ticked && !blocked, disabled: blocked, 'data-testid': 'rv-line-check',
        'aria-label': t('rpr.tick', { po: it.poNumber, line: label }),
        onchange: (e) => { s.ticked = e.target.checked; paintRow(); paint(); },
      });
      const input = h('input', {
        class: 'input rv-qty', inputmode: 'decimal', value: s.text, disabled: blocked || row.fixed, 'data-testid': 'rv-qty',
        'aria-label': t('rpr.qtyLabel', { po: it.poNumber, line: label }), 'aria-describedby': `rv-q-${row.ref}`,
        oninput: (e) => { s.text = e.target.value; take(); },
        onkeydown: (e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const next = stepped(row, Number.isFinite(s.value) ? s.value : row.max, e.key === 'ArrowUp' ? 1 : -1);
          s.text = qty(next);
          input.value = s.text;
          take();
        },
      });
      const fixedText = row.byAmount ? displayMoney(row.value, lang) : row.fixed && row.value != null ? qty(row.value) : null;
      const note = h('div', { class: 'rv-qnote', id: `rv-q-${row.ref}`, 'data-testid': 'rv-qty-note', 'aria-live': 'polite' });
      const sumNote = h('div', { class: 'rv-qnote bad-text', 'data-testid': 'rv-line-sum', 'aria-live': 'polite' });
      sumNotes.set(row, sumNote);
      const reason = pickList({
        testId: 'rv-reason', label: t('rpr.reasonLabel'), sized: true, value: s.reason,
        options: LOWER_REASONS.map((x) => ({ value: x, label: t(`rpr.reason.${x}`) })), onChange: (v) => { s.reason = v; },
      }).el;
      const left = h('td', { class: 'num', 'data-testid': 'rv-left' });
      const checks = h('td', { 'data-testid': 'rv-checks', 'data-state': row.state });
      const received = row.byAmount ? displayMoney(row.receivedAmount, lang) : row.received != null ? qty(row.received) : '—';
      const pct = row.ordered > 0 && row.received != null ? Math.min(1, row.received / row.ordered) : null;
      const tr = h('tr', { class: `rv-line ${row.state}`, 'data-testid': 'rv-line', 'data-ref': row.ref, 'data-state': row.state },
        h('td', null, tick),
        h('td', null, h('div', null, label), h('div', { class: 'muted sub' }, [lineNo ? t('rpr.lineNo', { n: lineNo }) : null, unitLabel].filter(Boolean).join(' · ')),
          it.lineLabel && it.lineLabel !== label ? h('div', { class: 'muted sub' }, t('rpr.planLabel', { label: it.lineLabel })) : null),
        showPeople ? h('td', null, row.people.join(', ') || '—') : null,
        h('td', { class: 'num' }, h('div', null, quantityText(it.unit, row.plan, lang)),
          // 1.76: what the service says was received of what it validated.
          it.validated != null && it.received != null ? h('div', { class: 'muted sub', 'data-testid': 'rv-of' }, t('rpr.receivedOf', { received: qty(it.received), validated: qty(it.validated) }))
            : h('div', { class: 'muted sub' }, monthName(plan.month, lang))),
        h('td', { class: 'num' }, h('div', null, received),
          pct != null ? h('div', { class: 'rv-bar', role: 'img', 'aria-label': t('rpr.barLabel', { pct: Math.round(pct * 100) }) }, h('span', { style: { width: `${Math.round(pct * 100)}%` } })) : null),
        h('td', { class: 'num rv-now' }, blocked ? h('span', { class: 'muted' }, '—') : fixedText != null ? h('span', { 'data-testid': 'rv-fixed' }, fixedText) : input, note, sumNote),
        left, checks);
      function take() {
        const res = checkQuantity(row, s.text, lang);
        if (res.error) {
          s.error = res.error;
          s.value = NaN;
        } else {
          s.error = null;
          s.value = res.value;
        }
        paintRow();
        paint();
      }
      function paintRow() {
        input.setAttribute('aria-invalid', s.error && s.ticked ? 'true' : 'false');
        tr.dataset.ticked = String(s.ticked && !blocked);
        if (s.error) note.replaceChildren(h('span', { class: 'bad-text', 'data-testid': 'rv-qty-error' }, icon('alert', { size: 12 }), t(s.error, { max: qty(row.max) })));
        // Lowering is routine (1.76): said, and its reason asked, only when the organization wants a reason.
        else if (askReason && !blocked && !row.fixed && lowered(row, s.value)) note.replaceChildren(h('div', { class: 'muted' }, t('rpr.lowered', { from: qty(row.max) })), reason);
        else note.replaceChildren();
        const after = blocked || !Number.isFinite(s.value) ? null : leftAfter(row, s.value);
        // Locked after it (1.77.1): what is left after it is released.
        const never = finals.has(rowGroup.get(row)) && after != null;
        left.replaceChildren(after == null ? '—' : row.byAmount ? displayMoney(after, lang) : qty(after),
          never ? h('div', { class: 'sub warn-text', 'data-testid': 'rv-left-released' }, t('blk.released')) : '');
        checks.replaceChildren(...[stateChip(row), ...row.reasons.map((x) => h('div', { class: `rv-why ${row.state === 'blocked' ? 'bad-text' : row.state === 'check' ? 'warn-text' : 'muted'}`, 'data-testid': 'rv-reason-text', 'data-reason': x.key },
          t(x.key, reasonParams(x.params)),
          // Changed since the plan was made (1.79.1): the plan read again from here.
          x.key === 'rpr.b.stale' ? [' ', refreshButton('rv-refresh-line')] : null)),
        row.state === 'ready' && !row.reasons.length ? h('div', { class: 'muted rv-why' }, t('rpr.matches', { received })) : null].filter(Boolean));
      }
      paintRow();
      rowPainters.set(row, paintRow);
      return tr;
    }

    // ----- "Receive N lines…": the receipts listed once more, then entered.
    async function confirmAndEnter() {
      const sel = selected();
      if (!sel.length || problems() || entering) return;
      const date = todayIso();
      if (!inPlanMonth(plan, date)) {
        toast(t('rpr.b.month'), 'bad', 8000);
        return;
      }
      const receipts = receiptsOf(r, sel, reads, finals);
      const wrong = receipts.find((x) => !x.ready);
      if (wrong) {
        toast(t('rpr.notReady', { po: wrong.order.number }), 'bad', 8000);
        return;
      }
      // Other people's POs ticked (1.86): said before anything is entered, each PO tagged whose it is.
      const notMine = [...new Set(sel.map((x) => rowGroup.get(x.row)).filter((g) => g?.whose && g.whose.kind !== 'own'))];
      const list = h('span', null, t('rpr.confirmText', { date }), closedWarning(),
        notMine.length ? h('div', { class: 'banner caution rv-confirm-others', 'data-testid': 'rv-confirm-not-mine' }, icon('users'),
          h('div', { class: 'grow' }, tn('rpr.confirmNotMine', notMine.length, { pos: notMine.map((g) => g.number).join(', ') }))) : null,
        h('ul', { class: 'rb-confirm', 'data-testid': 'rv-confirm-list' }, ...sel.map((x) => h('li', { 'data-whose': rowGroup.get(x.row)?.whose?.kind || 'own' },
          h('b', null, t('tl.poNumber', { po: x.row.item.poNumber })), ' ', rowGroup.get(x.row)?.whose?.kind !== 'own' ? whoseTag(rowGroup.get(x.row)) : null,
          ` · ${x.row.line?.description || x.row.item.lineLabel || ''} · `,
          h('b', null, x.row.byAmount ? displayMoney(x.value, lang) : quantityText(x.row.unit, x.value, lang)), ` · ${date}`))));
      // POs locked after it (1.77.1): a red section and a box to tick for each, before anything is entered.
      const lockedOnes = receipts.filter((x) => x.final).map((x) => {
        const never = releasedOf(x.group, x);
        x.released = never.text;
        return { po: String(x.order.number), never: never.text };
      });
      lock();
      const ok = lockedOnes.length
        ? await lockConfirm({ title: tn('rpr.confirmTitle', sel.length), text: list, locks: lockedOnes, confirmLabel: tn('rpr.enter', sel.length), demo: ctx.demo })
        : await confirmDialog({ title: tn('rpr.confirmTitle', sel.length), text: list, confirmLabel: tn('rpr.enter', sel.length), cancelLabel: t('rpr.back') });
      if (closed) return;
      if (!ok) {
        unlock();
        return;
      }
      await enter(r, receipts, sel, date);
    }
  }

  // ----- step 2: entered one PO at a time, each checked on Talentia's list; the first not confirmed stops the others

  async function enter(r, receipts, sel, date) {
    step('sending');
    entering = true;
    ctx.sending = true;
    m.setDismissible(false);
    m.setTitle(titleOf(true));
    const ticked = new Set(sel.map((x) => x.row));
    const valueOf = new Map(sel.map((x) => [x.row, x]));
    const results = r.groups.flatMap((g) => g.rows.map((row) => ({
      row, group: g, value: valueOf.get(row)?.value ?? null, reason: valueOf.get(row)?.reason ?? null,
      outcome: row.state === 'blocked' ? 'blocked' : ticked.has(row) ? 'waiting' : 'skipped',
      detail: row.state === 'blocked' ? t(row.reasons[0]?.key || 'rpr.b.closed', reasonParams(row.reasons[0]?.params)) : '',
    })));
    const table = h('tbody');
    const draw = () => table.replaceChildren(...results.map((x) => resultRow(x)));
    const status = h('div', { class: 'rd-opening', 'data-testid': 'rv-entering', role: 'status' }, h('span', { class: 'spinner sm' }), h('span'));
    m.setContent(h('div', { class: 'rv', 'data-testid': 'rv-progress' },
      h('p', { class: 'rv-lead' }, t('rpr.lead2')), closedWarning(), status,
      h('div', { class: 'table-wrap' }, h('table', { class: 'table rv-results' },
        h('thead', null, h('tr', null, h('th', null, t('rpr.col.po')), h('th', null, t('rpr.col.line')), h('th', { class: 'num' }, t('rpr.col.days')), h('th', null, t('rpr.col.result')))),
        table))));
    m.setFooter([]);
    draw();
    let stopped = null;
    const mineOf = (rec) => results.filter((x) => rec.selected.some((sel) => sel.row === x.row));
    await enterReceipts(ctx.service, receipts, {
      date, journal: receiptJournal,
      onStep: ({ rec, state, result, error, stoppedAt }) => {
        const mine = mineOf(rec);
        if (state === 'entering') {
          for (const x of mine) x.outcome = 'entering';
          status.lastChild.textContent = t('rpr.entering', { po: rec.order.number });
        } else if (state === 'booked') {
          // Locked after it (1.77.1): booked, and the PO locked (or, Talentia still listing it, said).
          const detail = !rec.final ? t('rpr.checked') : result?.listed ? t('blk.reviewListed') : t('blk.reviewDone', { never: rec.released || '' });
          // Final for the service only once read back and out of the receipts list.
          const final = !!rec.final && result?.outcome === 'booked' && !result?.listed;
          for (const x of mine) Object.assign(x, { outcome: 'received', detail, ...(final ? { final: true } : {}) });
        } else if (state === 'notSent') {
          for (const x of mine) Object.assign(x, { outcome: 'notEntered', detail: t('rpr.stoppedBefore', { po: stoppedAt }) });
        } else {
          const detail = state === 'busy' ? t('rpr.busy') : error ? errorText(error) : notBookedText(result);
          for (const x of mine) Object.assign(x, { outcome: state === 'unknown' ? 'unknown' : 'notEntered', detail });
          stopped = rec.order.number;
        }
        draw();
      },
    });
    entering = false;
    status.remove();
    // The lines confirmed by the user and by Talentia, for the service (1.75): days only, sent when the user kept it
    // ticked (else waiting in the outbox).
    const svc = sendsTo();
    const opts = sendOpts();
    let sent = null;
    if (svc) {
      status.lastChild.textContent = t('svc.r.sending', { service });
      m.el.querySelector('.rv')?.prepend(status);
      sent = await afterReview(ctx, { service: svc, tabId: live?.tabId ?? null, results, date, send: opts.send, blocked: opts.blocked }).catch(() => null);
      status.remove();
    }
    // Only now (1.93.1): closing or leaving before the results are kept would lose them for the service.
    ctx.sending = false;
    m.setDismissible(true);
    const counts = summaryCounts({
      received: results.filter((x) => x.outcome === 'received').length,
      days: results.filter((x) => x.outcome === 'received' && x.row.unit === 'day').reduce((s, x) => s + (Number(x.value) || 0), 0),
      skipped: results.filter((x) => x.outcome === 'skipped').length, blocked: results.filter((x) => x.outcome === 'blocked').length,
      notEntered: results.filter((x) => x.outcome === 'notEntered').length, unknown: results.filter((x) => x.outcome === 'unknown').length,
    }, lang);
    const text = () => summaryText(results, { month: plan.month, date, service, lang });
    const exportAs = (format) => busyClick(async () => {
      await saveTables({ name: t('rpr.file', { month: plan.month }), format, settings: ctx.settings, tables: [resultsTable(results)] });
    });
    m.setTitle(t('rpr.doneTitle', { month }));
    m.el.querySelector('.rv')?.prepend(h('div', { class: `banner ${stopped ? 'warn' : 'ok'}`, 'data-testid': 'rv-done' }, icon(stopped ? 'alert' : 'checkCircle'),
      h('div', { class: 'grow' }, h('div', { 'data-testid': 'rv-summary' }, counts), stopped ? h('div', null, t('rpr.stopped', { po: stopped })) : null)));
    if (sent) m.el.querySelector('[data-testid="rv-done"]')?.after(sentBanner(svc, sent));
    const received = results.filter((x) => x.outcome === 'received');
    tell(received.length ? 'done' : stopped ? 'failed' : 'cancelled', received.length ? resultSummary(sent?.entries?.length ? sent.entries
      : [{ kind: 'receipt', body: { lines: received.map((x) => ({ unit: x.row.unit, quantity: x.value })) } }]) : '');
    m.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': 'rv-copy', onclick: () => copyText(text(), t('rpr.copied')) }, icon('copy', { size: 16 }), t('rpr.copy')),
      h('button', { type: 'button', class: 'btn', 'data-testid': 'rv-export-xlsx', onclick: exportAs('xlsx') }, icon('download', { size: 16 }), t('rpr.exportXlsx')),
      h('button', { type: 'button', class: 'btn', 'data-testid': 'rv-export-csv', onclick: exportAs('csv') }, icon('download', { size: 16 }), t('rpr.exportCsv')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rv-done-close', onclick: () => m.close() }, t('rpr.done')),
    ]);
    m.el.querySelector('[data-testid="rv-done-close"]')?.focus();
    onDone?.();
  }

  // ----- POs received automatically only (1.79): the service told, through the same outbox and sending; nothing entered.
  // Only the blocked lines reported (1.79.1: none received): their feedback through the outbox, nothing entered.
  async function reportBlocked(r) {
    const svc = sendsTo();
    if (!svc || entering || closed) return;
    entering = true;
    lock();
    m.setDismissible(false);
    m.el.querySelectorAll('.modal-foot button').forEach((b) => { b.disabled = true; });
    const results = r.groups.flatMap((g) => g.rows.filter((row) => row.state === 'blocked').map((row) => ({ row, group: g, outcome: 'blocked' })));
    const sent = await afterReview(ctx, { service: svc, tabId: live?.tabId ?? null, results, date: todayIso(), send: true, blocked: true }).catch(() => null);
    entering = false;
    m.setDismissible(true);
    const n = sent?.sent || 0;
    const all = !!sent && !sent.stop && !sent.problems && sent.sent > 0;
    m.setContent(h('div', { class: 'rv', 'data-testid': 'rv-reported-box' }, all
      ? h('div', { class: 'banner ok', 'data-testid': 'rv-reported' }, icon('checkCircle'), h('span', { class: 'grow' }, tn('rpr.reported', n, { service })))
      : sentBanner(svc, sent || { entries: [] })));
    tell(all ? 'done' : 'failed', '');
    m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rv-done-close', onclick: () => m.close() }, t('rpr.done'))]);
    m.el.querySelector('[data-testid="rv-done-close"]')?.focus();
  }

  async function tellAuto(rows) {
    const svc = sendsTo();
    if (!svc || entering || closed) return;
    entering = true;
    lock();
    step('sending');
    m.setDismissible(false);
    m.el.querySelectorAll('.modal-foot button').forEach((b) => { b.disabled = true; });
    const results = rows.map((row) => ({ row, outcome: 'blocked' }));
    const sent = await afterReview(ctx, { service: svc, tabId: live?.tabId ?? null, results, date: todayIso(), send: true, blocked: false }).catch(() => null);
    entering = false;
    m.setDismissible(true);
    const all = !!sent && !sent.stop && !sent.problems && sent.sent > 0;
    m.setContent(h('div', { class: 'rv', 'data-testid': 'rv-told-box' }, all
      ? h('div', { class: 'banner ok', 'data-testid': 'rv-told' }, icon('checkCircle'), h('span', { class: 'grow' }, t('svc.r.told', { service })))
      : sentBanner(svc, sent || { entries: [] })));
    tell(all ? 'done' : 'failed', '');
    m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'rv-done-close', onclick: () => m.close() }, t('rpr.done'))]);
    m.el.querySelector('[data-testid="rv-done-close"]')?.focus();
  }

  // What became of the results for the service: sent, waiting (unticked, or a stop), or kept with a problem.
  function sentBanner(svc, out) {
    const name = service;
    if (!out.entries?.length) return h('div', { class: 'banner info', 'data-testid': 'rv-sent', 'data-state': 'none' }, icon('info'), h('span', { class: 'grow' }, t('svc.r.none', { service: name })));
    if (out.stop) {
      const said = h('div', { class: 'banner warn', 'data-testid': 'rv-sent', 'data-state': 'stopped', 'data-key': out.stop.key }, icon('alert'),
        h('span', { class: 'grow' }, `${problemText(svc, out.stop, out.answer)} ${tn('svc.r.waiting', out.entries.length - out.sent, { service: name })}`));
      if (!reachProblem(out.stop)) return said;
      // The service not reached (1.77.1): waited for while this stays open, then the results sent by themselves.
      const keys = out.entries.map((e) => e.key);
      const box = reachBox(svc, out.stop, {
        testId: 'rv-reach',
        retry: async () => {
          const again = await sendEntries(ctx, svc, keys);
          if (again.stop) return again.stop;
          wrap.replaceChildren(sentBanner(svc, { ...again, entries: again.done?.length ? again.done : out.entries }));
          return null;
        },
      });
      const wrap = h('div', { class: 'rv-sent-wrap' }, said, box.el);
      return wrap;
    }
    if (out.kept) return h('div', { class: 'banner info', 'data-testid': 'rv-sent', 'data-state': 'kept' }, icon('clock'), h('span', { class: 'grow' }, tn('svc.r.waiting', out.kept, { service: name })));
    return h('div', { class: `banner ${out.problems ? 'warn' : 'ok'}`, 'data-testid': 'rv-sent', 'data-state': out.problems ? 'problems' : 'sent' }, icon(out.problems ? 'alert' : 'send'),
      // Read back in Talentia, then taken by the service: confirmed there (1.76).
      h('span', { class: 'grow' }, t('svc.r.confirmed', { service: name, summary: resultSummary(out.entries.filter((e) => e.status === 'sent')) }), out.problems ? ` ${tn('svc.ob.problems', out.problems)}` : ''));
  }

  const OUT = { waiting: ['clock', 'muted'], entering: ['truck', 'info'], received: ['checkCircle', 'ok'], skipped: ['minus', 'muted'], blocked: ['x', 'bad'], notEntered: ['alert', 'bad'], unknown: ['alert', 'warn'] };
  function resultRow(x) {
    const [iconName, tone] = OUT[x.outcome];
    const it = x.row.item;
    const days = ['received', 'unknown', 'entering', 'waiting'].includes(x.outcome) ? (x.row.byAmount ? displayMoney(x.value, lang) : qty(x.value)) : '—';
    return h('tr', { 'data-testid': 'rv-result', 'data-ref': x.row.ref, 'data-outcome': x.outcome },
      h('td', { class: 'mono' }, it.poNumber), h('td', null, x.row.line?.description || it.lineLabel || '—'), h('td', { class: 'num' }, days),
      h('td', { class: `rv-out ${tone}` }, icon(iconName, { size: 14 }), h('span', null, t(`rpr.out.${x.outcome}`)), x.detail ? h('span', { class: 'muted' }, ` · ${x.detail}`) : null));
  }

  function resultsTable(results) {
    return {
      name: t('rpr.sheet'),
      columns: [t('rpr.col.po'), t('rpr.col.company'), t('rpr.col.line'), t('rpr.col.lineId'), t('rpr.col.unit'), t('rpr.col.validated'), t('rpr.col.now'), t('rpr.col.result'),
        t('rpr.col.detail'), t('rpr.col.reason')].map((header, i) => ({ header, type: i === 5 || i === 6 ? 'number' : 'text' })),
      rows: results.map((x) => [x.row.item.poNumber, x.row.item.company, x.row.line?.description || x.row.item.lineLabel || '', x.row.item.lineId || '', x.row.unit,
        x.row.byAmount ? '' : x.row.plan ?? '', x.outcome === 'received' && !x.row.byAmount ? x.value : '', t(`rpr.out.${x.outcome}`), x.detail || '',
        x.outcome === 'received' && x.reason ? t(`rpr.why.${x.reason}`) : '']),
    };
  }

  function notBookedText(result) {
    if (!result) return t('rpr.notConfirmed');
    if (result.outcome === 'refused') return result.lines.map((l) => (l.status === 'error' ? l.message || t('rd.refused') : l.error ? errorText(l.error) : t('rd.refused'))).join(' · ');
    if (result.outcome === 'changed') return result.reason === 'received' ? t('rpr.changedReceived') : result.reason === 'pending' ? t('rb.changed.pending') : t('rpr.changed');
    return result.failure ? errorText(result.failure) : result.outcome === 'unknown' ? '' : t('rpr.notConfirmed');
  }

  function notNowBox(r) {
    if (!r.waiting.length && !r.attention.length && !r.notFound.length && !r.others.length) return null;
    const list = (items) => items.map((it) => `PO ${it.poNumber}${it.lineLabel ? ` · ${it.lineLabel}` : ''} (${it.quantity != null ? quantityText(it.unit, it.quantity, lang) : '—'})`).join(', ');
    return h('div', { class: 'rv-notnow', 'data-testid': 'rv-not-now' },
      h('h3', null, t('rpr.notNow')),
      r.waiting.length ? h('p', { 'data-testid': 'rv-waiting' }, icon('clock', { size: 14 }), h('b', null, t('rpr.waiting', { service })), ' ', list(r.waiting), '. ', t('rpr.waitingWhy')) : null,
      r.attention.length ? h('p', { 'data-testid': 'rv-attention' }, icon('alert', { size: 14 }), h('b', null, t('rpr.attention')), ' ',
        r.attention.map((it) => `PO ${it.poNumber}: ${reasonText(it.reason)}`).join(' · ')) : null,
      r.notFound.length ? h('p', { 'data-testid': 'rv-not-found' }, icon('search', { size: 14 }), h('b', null, t('rpr.notFound')), ' ',
        ...notFoundParts(ctx, r.notFound, (items) => [...new Set(items.map((it) => t('rpr.notFoundPo', { po: it.poNumber, company: it.company })))].join(', '))) : null,
      // Other people's POs, left out under Mine (1.86): counted, never read nor received from here.
      r.others.length ? h('p', { 'data-testid': 'rv-others' }, icon('users', { size: 14 }), h('b', null, tn('rpr.others', r.others.length, { pos: r.counts.othersPos })), ' ', t('rpr.othersWhy')) : null);
  }

  // Whose a PO shown is when not the user's (1.86): "Covering · <name>" or "Not yours · <name>".
  function whoseTag(g) {
    const w = g?.whose;
    if (!w || w.kind === 'own') return null;
    const name = w.name || nameOfLogin(w.kind === 'covering' ? w.code : w.login) || w.login || '—';
    const text = w.kind === 'covering' ? t('rpr.whose.covering', { name }) : t('rpr.whose.other', { name });
    return h('span', { class: `whose-tag ${w.kind}`, 'data-testid': 'rv-whose', 'data-kind': w.kind, title: t(w.kind === 'covering' ? 'rpr.whose.coveringTip' : 'rpr.whose.otherTip', { name }) },
      icon(w.kind === 'covering' ? 'users' : 'user', { size: 12 }), h('span', { class: 'nm' }, text));
  }

  // A reason's values as said: quantities in the user's format.
  function reasonParams(p = {}) {
    const out = { ...p };
    for (const k of ['now', 'then', 'left', 'days', 'qty']) if (typeof out[k] === 'number') out[k] = qty(out[k]);
    if (out.days == null) out.days = '—';
    return out;
  }

  function stateChip(row) {
    const [name, tone, label] = row.state === 'ready' ? ['check', 'ok', 'rpr.s.ready'] : row.state === 'check' ? ['alert', 'warn', 'rpr.s.check'] : ['x', 'bad', 'rpr.s.blocked'];
    return h('span', { class: `chip rv-state ${tone}`, 'data-testid': 'rv-state' }, icon(name, { size: 12 }), t(label));
  }

  return m;
}

function chip(id, tone, iconName, text) {
  return h('span', { class: `chip rv-chip ${tone}`, 'data-testid': `rv-chip-${id}` }, icon(iconName, { size: 12 }), h('span', null, text));
}
