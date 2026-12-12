// The companion service in the pages (1.69, docs/companion.md): its receipt plan imported from a file (Purchase orders →
// Active), shown on the POs and lines it names, and filling in receipts of its month once every check passes (the user
// checks and confirms; the receipt is entered as any other); the snapshot exported as a file (Reports). Files only: PO
// Boost does not contact the companion, and asks for no access to its site.
import { h, icon } from './dom.js';
import { openModal, toast, busyClick } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { displayNumber, displayMoney, displayDate, todayIso, dateFormat, localeOf } from '../lib/format.js';
import * as store from '../lib/store.js';
import { companionOfSettings, companionFiles } from '../lib/org-config.js';
import { parsePlan, activePlan, planItemsOf, planNotFound, checkPlanItem, inPlanMonth, planLastDay, PLAN_LIMITS, PLAN_REASONS } from '../lib/companion-plan.js';
import { collectSnapshot, snapshotProblems, snapshotItems, scopedOrders, SNAPSHOT_LIMITS } from '../lib/companion-snapshot.js';
import { exportFileName, toJsonText } from '../lib/backup.js';
import { ownersOf } from '../lib/owner.js';
import { inScope, scopeCompanies } from '../lib/companies.js';
import { downloadBlob } from './exports.js';

export const companionOf = (ctx) => companionOfSettings(ctx.config?.org);
export const companionFilesOn = (ctx) => companionFiles(ctx.config?.org);

// The plan in use today (lib/companion-plan.js activePlan): none once its month's receipts are due, and it is then
// deleted from this browser.
export function planNow(ctx) {
  if (!companionFilesOn(ctx)) return null;
  const stored = ctx.companionPlan ?? null;
  const plan = activePlan(stored, todayIso());
  if (stored && !plan) {
    ctx.companionPlan = null;
    store.set(store.KEYS.companionPlan, null).catch(() => {});
  }
  return plan;
}

const monthName = (ym, lang = getLanguage()) => dateFormat(localeOf(lang), { month: 'long', year: 'numeric' }).format(new Date(`${ym}-01T00:00:00`));
const qty = (n) => displayNumber(n, getLanguage());

// An item's quantity as said: "19.75 days", "1 month", "the deliverable", "what is left".
export function itemQuantity(item) {
  if (item.unit === 'deliverable') return t(item.quantity === 1 ? 'cpl.q.deliverable' : 'cpl.q.rest');
  if (item.quantity == null) return t('cpl.q.unknown');
  return tn(`cpl.q.${item.unit}`, item.quantity, { qty: qty(item.quantity) });
}
export const reasonText = (code) => (PLAN_REASONS.includes(code) ? t(`cpl.reason.${code}`) : t('cpl.reason.other', { code: code || '—' }));

// What an item says on its own: approved, waiting for approval, or why it needs attention.
export function itemText(ctx, item) {
  const name = companionOf(ctx)?.name || '';
  if (item.status === 'approved') return t('cpl.chip.approved', { qty: itemQuantity(item), name });
  if (item.status === 'confirmed') return t('cpl.chip.waiting', { qty: itemQuantity(item) });
  return t('cpl.chip.attention', { reason: reasonText(item.reason) });
}

// An item's details, on hover: its people (names only when the settings let the companion send them), why this quantity,
// its revision.
function itemTip(ctx, item) {
  const names = companionOf(ctx)?.features?.peopleNames === true;
  const c = item.components;
  return [
    item.lineLabel || item.poLabel || '',
    c ? t('cpl.tip.components', { approved: qty(c.approvedThisMonth ?? 0), carried: qty(c.carriedOver ?? 0), advance: qty(c.advanceUsed ?? 0) }) : '',
    item.people.length ? t('cpl.tip.people', { people: item.people.map((p) => (names && p.name) || p.ref).join(', ') }) : '',
    t('cpl.tip.ref', { ref: item.ref, revision: item.revision }),
  ].filter(Boolean).join('\n');
}

const TONES = { approved: 'ok', confirmed: 'wait', needs_attention: 'warn' };
const chip = (text, tone, { title = null, testId = 'plan-chip', status = '' } = {}) => h('span', { class: `chip plan-chip ${tone}`, 'data-testid': testId, 'data-status': status, title },
  icon(tone === 'ok' ? 'checkCircle' : tone === 'warn' ? 'alert' : 'clock', { size: 12 }), h('span', null, text));

// The chips of a PO in a list (approved ones added up by unit, then those waiting, then those needing attention), or null.
export function planChips(ctx, order) {
  const plan = planNow(ctx);
  const items = planItemsOf(plan, { company: order?.company || ctx.service?.company || '', number: order?.number });
  if (!items.length) return null;
  const name = companionOf(ctx)?.name || '';
  const sum = (list, unit) => list.filter((it) => it.unit === unit && it.quantity != null).reduce((s, it) => s + it.quantity, 0);
  const out = [];
  for (const status of ['approved', 'confirmed']) {
    const list = items.filter((it) => it.status === status);
    if (!list.length) continue;
    const parts = ['day', 'month'].filter((u) => list.some((it) => it.unit === u)).map((u) => tn(`cpl.q.${u}`, sum(list, u), { qty: qty(sum(list, u)) }));
    if (list.some((it) => it.unit === 'deliverable')) parts.push(t(list.some((it) => it.quantity === 1) ? 'cpl.q.deliverable' : 'cpl.q.rest'));
    const text = status === 'approved' ? t('cpl.chip.approved', { qty: parts.join(' + '), name }) : t('cpl.chip.waiting', { qty: parts.join(' + ') });
    out.push(chip(text, TONES[status], { status, title: list.map((it) => itemTip(ctx, it)).join('\n\n') }));
  }
  for (const it of items.filter((x) => x.status === 'needs_attention')) out.push(chip(itemText(ctx, it), 'warn', { status: it.status, title: itemTip(ctx, it) }));
  return h('div', { class: 'plan-chips', 'data-testid': 'plan-chips' }, ...out);
}

// ---------------------------------------------------------------- importing a plan

// Reads a plan file (`file`: a File) and keeps it; resolves to whether it was kept. Problems are said.
export async function importPlanFile(ctx, file) {
  if (file.size > PLAN_LIMITS.bytes) {
    toast(t('cpl.err.tooLarge'), 'bad', 8000);
    return false;
  }
  let textOf;
  try {
    textOf = await file.text();
  } catch {
    toast(t('cpl.err.read'), 'bad', 8000);
    return false;
  }
  const result = parsePlan(textOf, { today: todayIso(), settings: ctx.settings, name: file.name });
  if (result.problems) {
    const p = result.problems;
    toast(`${t('cpl.err.title')} ${p.slice(0, 3).map((x) => t(x.key, { ...(x.params || {}), month: x.params?.month ? monthName(x.params.month) : '' }) + (x.path ? ` (${x.path})` : '')).join(' ')}`, 'bad', 12000);
    return false;
  }
  await store.set(store.KEYS.companionPlan, result.plan);
  ctx.companionPlan = result.plan;
  ctx.planEvents?.dispatchEvent(new Event('change'));
  toast(tn('cpl.imported', result.plan.items.length, { month: monthName(result.plan.month) }), 'ok', 6000);
  return true;
}

// Purchase orders → Active: the button that imports a plan file (with the companion's file exchange on).
export function importPlanButton(ctx) {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': 'plan-file-input',
    onchange: async () => {
      const f = input.files?.[0];
      input.value = '';
      if (f) await importPlanFile(ctx, f);
    },
  });
  const btn = h('button', {
    type: 'button', class: 'btn', 'data-testid': 'plan-import', title: t('cpl.importTip', { name: companionOf(ctx)?.name || '' }), onclick: () => input.click(),
  }, icon('upload', { size: 16 }), h('span', null, t('cpl.import')));
  return h('span', { class: 'plan-import' }, btn, input);
}

// Purchase orders → Active: the plan in use, what it holds, the items whose PO is not in the user's Talentia lists (once
// they are read: `orders`, null meanwhile), receiving its approved items (`onReceive(orders)`, those `canReceive` takes),
// and removing it.
export function planBanner(ctx, { orders = null, onReceive = null, canReceive = () => true } = {}) {
  const plan = planNow(ctx);
  if (!plan) return null;
  const c = companionOf(ctx);
  const lang = getLanguage();
  const count = (status) => plan.items.filter((it) => it.status === status).length;
  const counts = [
    count('approved') ? tn('cpl.n.approved', count('approved')) : null,
    count('confirmed') ? tn('cpl.n.waiting', count('confirmed')) : null,
    count('needs_attention') ? tn('cpl.n.attention', count('needs_attention')) : null,
  ].filter(Boolean).join(' · ') || t('cpl.n.none');
  const missing = orders ? planNotFound(plan, orders) : [];
  const byPo = new Map();
  for (const it of missing) byPo.set(`${it.company}|${it.poNumber}`, [...(byPo.get(`${it.company}|${it.poNumber}`) || []), it]);
  const receivable = orders ? orders.filter((o) => canReceive(o) && planItemsOf(plan, o).some((it) => it.status === 'approved')) : [];
  const remove = h('button', {
    type: 'button', class: 'btn sm ghost', 'data-testid': 'plan-remove', title: t('cpl.removeTip'),
    onclick: busyClick(async () => {
      await store.set(store.KEYS.companionPlan, null);
      ctx.companionPlan = null;
      ctx.planEvents?.dispatchEvent(new Event('change'));
      toast(t('cpl.removed'), 'info', 5000);
    }),
  }, icon('trash', { size: 14 }), t('cpl.remove'));
  const receive = onReceive && receivable.length ? h('button', {
    type: 'button', class: 'btn sm primary', 'data-testid': 'plan-receive', onclick: () => onReceive(receivable),
  }, icon('truck', { size: 14 }), tn('cpl.receive', receivable.length)) : null;
  return h('div', { class: 'banner info plan-banner', 'data-testid': 'plan-banner', 'data-month': plan.month }, icon('clipboard'),
    h('div', { class: 'grow' },
      h('div', null, h('b', null, t('cpl.banner', { month: monthName(plan.month, lang), name: c?.name || '' })), ' · ',
        h('span', { 'data-testid': 'plan-counts' }, counts), ' · ', t('cpl.until', { day: planLastDay(plan) })),
      h('div', { class: 'muted plan-from' }, t('cpl.from', { file: plan.name || '—', at: displayDate(todayIso(new Date(plan.importedAt)), lang), generated: String(plan.generatedAt).slice(0, 10) })),
      byPo.size ? h('div', { class: 'plan-missing', 'data-testid': 'plan-not-found' }, h('b', null, t('cpl.notFound')), ' ',
        [...byPo.values()].map((list) => tn('cpl.notFoundPo', list.length, { po: list[0].poNumber, company: list[0].company })).join(' · ')) : null),
    h('div', { class: 'plan-actions' }, receive, remove));
}

// A PO's page: its items, each with its line (Active).
export function planBox(ctx, order) {
  const plan = planNow(ctx);
  const items = planItemsOf(plan, { company: order?.company || ctx.service?.company || '', number: order?.number });
  if (!items.length) return null;
  return h('div', { class: 'banner info plan-po', 'data-testid': 'po-plan' }, icon('clipboard'),
    h('div', { class: 'grow' }, h('div', null, h('b', null, t('cpl.banner', { month: monthName(plan.month), name: companionOf(ctx)?.name || '' }))),
      h('ul', { class: 'plan-items' }, ...items.map((it) => h('li', { 'data-testid': 'po-plan-item', 'data-status': it.status },
        chip(itemText(ctx, it), TONES[it.status], { status: it.status, title: itemTip(ctx, it) }), ' ',
        h('span', { class: 'muted' }, it.lineLabel || (it.lineId ? t('cpl.line', { id: it.lineId }) : t('cpl.noLine'))))))));
}

// ---------------------------------------------------------------- filling a receipt in

// What the plan does to a receipt of `order` being entered (`lines`: its lines just read from Talentia, `rplan`: lib/
// receipt-plan.js receiptPlan's), or null without items: { plan, fills (Map index → { value, byAmount }: approved items
// whose checks all passed), notes (Map index → elements under the line), banner, failed (how many) }.
export function planForReceipt(ctx, order, lines, rplan) {
  const plan = planNow(ctx);
  const items = planItemsOf(plan, { company: order?.company || ctx.service?.company || '', number: order?.number });
  if (!items.length) return null;
  const today = todayIso();
  const fills = new Map();
  const notes = new Map();
  const loose = [];
  let failed = 0;
  for (const item of items) {
    let check = checkPlanItem(item, { plan, lines, today });
    // A line Talentia says has nothing left takes nothing.
    if (check.status === 'ready' && rplan?.lines?.[check.index] && !rplan.lines[check.index].open) check = { status: 'check_failed', reason: 'nothingLeft', params: {} };
    if (check.status === 'ready') fills.set(check.index, { value: check.value, byAmount: check.byAmount, item });
    if (check.status === 'check_failed') failed += 1;
    const index = check.index ?? (lines || []).findIndex((l) => String(l.id) === String(item.lineId));
    const el = h('div', { class: 'plan-note', 'data-testid': 'plan-note', 'data-status': check.status === 'ready' ? 'filled' : check.status, 'data-ref': item.ref },
      chip(itemText(ctx, item), TONES[item.status], { status: item.status, title: itemTip(ctx, item) }),
      check.status === 'ready' ? h('span', { class: 'muted' }, t(check.byAmount ? 'cpl.filledAmount' : 'cpl.filled', { amount: displayMoney(check.value, getLanguage()) })) : null,
      check.status === 'check_failed' ? h('span', { class: 'bad', 'data-testid': 'plan-failed', 'data-reason': check.reason }, t(`cpl.fail.${check.reason}`, failParams(check))) : null);
    if (index >= 0) notes.set(index, [...(notes.get(index) || []), el]);
    else loose.push(el);
  }
  const banner = h('div', { class: `banner ${failed ? 'warn' : 'info'} plan-receipt`, 'data-testid': 'plan-receipt' }, icon('clipboard'),
    h('div', { class: 'grow' },
      h('div', null, h('b', null, t('cpl.banner', { month: monthName(plan.month), name: companionOf(ctx)?.name || '' })), ' · ',
        fills.size ? tn('cpl.filledN', fills.size) : t('cpl.filledNone'), failed ? ` · ${tn('cpl.failedN', failed)}` : ''),
      h('div', { class: 'muted' }, t('cpl.checkThem', { day: displayDate(planLastDay(plan), getLanguage()) })),
      ...loose));
  return { plan, fills, notes, banner, failed };
}

const failParams = (check) => {
  const p = check.params || {};
  return { now: p.now != null ? qty(p.now) : '', then: p.then != null ? qty(p.then) : '', left: p.left != null ? qty(p.left) : '' };
};

// Whether a receipt dated `date` may be booked with the plan's quantities filled in: within the plan's month, never after
// its end. Null when it may; else the reason, said.
export function planDateProblem(planned, date) {
  if (!planned?.fills?.size || inPlanMonth(planned.plan, date)) return null;
  return t('cpl.why.date', { month: monthName(planned.plan.month), day: displayDate(planLastDay(planned.plan), getLanguage()) });
}

// ---------------------------------------------------------------- the snapshot

// Reports: the card that exports the snapshot for the companion (its file exchange on). `orders()`: the POs Talentia's
// lists hold now.
export function companionExportCard(ctx, { orders }) {
  const c = companionOf(ctx);
  const connected = ctx.service.state.status === 'connected';
  const all = orders();
  const scoped = scopedOrders(all, c);
  // Its companies PO Boost does not list (1.71: every company listed is in one export).
  const others = c.scope.companies.filter((code) => !inScope(ctx.service.scope, code));
  const empty = !c.scope.companies.length || !c.scope.suppliers.length;
  const btn = h('button', {
    type: 'button', class: 'btn sm primary', 'data-testid': 'rp-companion-export', disabled: !connected || !scoped.length,
    title: !connected ? t('cx.signedOut') : !scoped.length ? t('cx.none') : null,
    onclick: () => exportDialog(ctx, { orders: all }),
  }, icon('download', { size: 14 }), t('cx.export'));
  return h('section', { class: 'card rp-card rp-companion', 'data-testid': 'rp-companion', 'data-count': String(scoped.length) },
    h('div', { class: 'rp-head' }, h('span', { class: 'cap-icon' }, icon('upload')), h('h3', null, t('cx.title', { name: c.name }))),
    h('p', { class: 'help' }, t(c.features.invoicesInSnapshot ? 'cx.textInvoices' : 'cx.text', { name: c.name })),
    h('div', { class: 'rp-meta', 'data-testid': 'rp-companion-meta' }, [
      tn('cx.scope', scoped.length, { company: scopeCompanies(ctx.service.scope).filter((code) => c.scope.companies.includes(code)).join(', ') || '—' }),
      tn('cx.scopeCompanies', c.scope.companies.length), tn('cx.scopeSuppliers', c.scope.suppliers.length),
    ].join(' · ')),
    empty ? h('p', { class: 'help warn-text', 'data-testid': 'rp-companion-empty' }, t('cx.emptyScope')) : null,
    others.length ? h('p', { class: 'help' }, t('cx.others', { companies: others.join(', ') })) : null,
    h('div', { class: 'rp-actions' }, btn));
}

// Reading every PO of the scope, one at a time, with its progress and a Stop; then the file.
function exportDialog(ctx, { orders }) {
  const c = companionOf(ctx);
  const ctrl = new AbortController();
  const bar = h('progress', { max: '1', value: '0', 'data-testid': 'cx-progress', 'aria-label': t('cx.reading') });
  const label = h('div', { class: 'muted', 'data-testid': 'cx-step' }, t('cx.starting'));
  const stop = h('button', { type: 'button', class: 'btn', 'data-testid': 'cx-stop', onclick: () => ctrl.abort() }, t('cx.stop'));
  const m = openModal({ title: t('cx.title', { name: c.name }), size: 'md', testId: 'cx-dialog', dismissible: false, onClose: () => ctrl.abort() });
  m.setContent(h('div', { class: 'cx-body' }, h('p', null, t('cx.reading')), bar, label));
  m.setFooter([stop]);
  const close = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'cx-close', onclick: () => m.close() }, t('g.close'));
  (async () => {
    let doc;
    try {
      doc = await collectSnapshot({
        service: ctx.service, orders, companion: c, settings: ctx.settings, today: todayIso(), owners: ownersOf(ctx), lastRead: (o) => ctx.ownership?.lastRead?.(o) || null, linksOf: (o) => ctx.links?.forSnapshot(o) || null,
        busy: () => !!ctx.sending || ctx.attaching > 0, signal: ctrl.signal,
        onProgress: ({ done, total, order }) => {
          bar.max = String(Math.max(1, total));
          bar.value = String(done);
          label.textContent = order ? t('cx.step', { done: done + 1, total, po: order.number }) : t('cx.making');
        },
      });
    } catch (err) {
      m.setDismissible(true);
      m.setContent(h('div', { class: `banner ${err?.name === 'AbortError' ? 'info' : 'bad'}`, 'data-testid': 'cx-failed' }, icon(err?.name === 'AbortError' ? 'info' : 'alert'),
        h('div', { class: 'grow' }, err?.name === 'AbortError' ? t('cx.stopped') : t('cx.failed', { error: errorText(err) }))));
      m.setFooter([close]);
      return;
    }
    const problems = snapshotProblems(doc);
    const textOut = toJsonText(doc);
    m.setDismissible(true);
    if (problems.length || new TextEncoder().encode(textOut).length > SNAPSHOT_LIMITS.bytes) {
      m.setContent(h('div', { class: 'banner bad', 'data-testid': 'cx-failed' }, icon('alert'),
        h('div', { class: 'grow' }, t('cx.tooLarge', { items: snapshotItems(doc), max: SNAPSHOT_LIMITS.items }))));
      m.setFooter([close]);
      return;
    }
    const name = exportFileName(t('cx.file'));
    downloadBlob(name, new Blob([textOut], { type: 'application/json' }));
    const exact = doc.receiptLines.filter((x) => x.confidence === 'exact').length;
    m.setContent(h('div', { class: 'banner ok', 'data-testid': 'cx-done' }, icon('checkCircle'),
      h('div', { class: 'grow' }, h('div', null, t('cx.saved', { name })),
        h('div', { class: 'muted' }, [tn('cx.n.pos', doc.pos.length), tn('cx.n.lines', doc.lines.length), tn('cx.n.receipts', doc.receipts.length),
          t('cx.n.receiptLines', { exact, inferred: doc.receiptLines.length - exact }), doc.invoices ? tn('cx.n.invoices', doc.invoices.length) : null].filter(Boolean).join(' · ')),
        h('div', { class: 'muted' }, t('cx.give', { name: c.name })))));
    m.setFooter([close]);
  })();
  return m;
}
