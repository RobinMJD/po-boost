// The companion service in the pages (1.69, docs/companion.md): its receipt plan imported from a file (Purchase orders →
// Active), shown on the POs and lines it names, and received through its review (1.74, ui/receipt-review.js: every line
// checked against Talentia, nothing entered until the user confirms); the snapshot exported as a file (Reports). Files
// only: PO Boost does not contact the service, and asks for no access to its site. The service is the organization
// settings' (1.74, lib/services.js): the one a request came from (1.75.1), the one the plan in use was taken from, or,
// for a file, the only one allowing it (`receivePlan`, `sendSnapshot`), or the one the user picks when several do.
import { h, icon } from './dom.js';
import { pickList } from './list-field.js';
import { openModal, toast, busyClick } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber, displayDate, todayIso, dateFormat, localeOf } from '../lib/format.js';
import * as store from '../lib/store.js';
import { serviceFor, servicesOf, serviceName, allows } from '../lib/services.js';
import { parsePlan, activePlan, planItemsOf, planNotFound, planLastDay, notFoundReasons, PLAN_LIMITS, PLAN_REASONS } from '../lib/companion-plan.js';
import { scopePlan, planExplicit } from '../lib/receipt-review.js';
import { exportDialog } from './export-job.js';

// The services allowing `feature` (lib/services.js).
export const servicesWith = (ctx, feature) => servicesOf(ctx.config?.org).filter((s) => allows(s, feature));
// The service of the plan in use (the one it was taken from, 1.75.1), still allowing plans; null for a plan of none
// (`service` ''), one kept before 1.75.1 (no `service`) or whose service is gone: never another service in its place
// (1.75.2). The first one snapshots may go to (a request names its own: never this one in its place).
export function planServiceOf(ctx, plan = ctx.companionPlan) {
  const id = plan?.service;
  return (id && servicesWith(ctx, 'receivePlan').find((s) => s.id === id)) || null;
}
// Whether the plan's service must be asked (1.75.2): a plan kept before 1.75.1, or whose service is gone; not one the user
// said is of none.
export const planNeedsService = (ctx, plan) => !!plan && plan.service !== '' && !planServiceOf(ctx, plan) && servicesWith(ctx, 'receivePlan').length > 0;
export const snapshotServiceOf = (ctx) => serviceFor(ctx.config?.org, 'sendSnapshot');
export const companionFilesOn = (ctx) => servicesWith(ctx, 'receivePlan').length > 0;
export const snapshotFilesOn = (ctx) => !!snapshotServiceOf(ctx);
export const planServiceName = (ctx, service = planServiceOf(ctx)) => (service ? serviceName(service, getLanguage()) : t('cpl.noService'));
// Whether the plan's people may be named (its service allows `peopleNames`).
export const planNames = (ctx, service = planServiceOf(ctx)) => allows(service, 'peopleNames');
// A service as the snapshot reads it: its name, its scope, and whether invoices go in (a 1.69 companion's switch). The
// service given (the one a request came from, or the one the user picked), else the only one snapshots go to.
export function companionOf(ctx, service = snapshotServiceOf(ctx)) {
  const s = service;
  return s ? { id: s.id, name: serviceName(s, getLanguage()), scope: s.scope, features: { invoicesInSnapshot: s.invoices === true } } : null;
}

// For a file (no service asked): the only service allowing `feature`, or the one the user picks among several; null when
// the user closes the choice. `always`: asked even of one (1.75.2: a plan whose service is not known); `none`: the user
// may say it is of none ('': no service, its results sent nowhere).
export function pickService(ctx, feature, { title, always = false, none = false }) {
  const list = servicesWith(ctx, feature);
  if (!always && list.length < 2) return Promise.resolve(list[0] || null);
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({ title, size: 'sm', testId: 'svc-pick', onClose: () => { if (!done) { done = true; resolve(null); } } });
    m.setContent(h('div', { class: 'svc-pick' }, h('p', null, t('svc.pick.text')),
      h('ul', { class: 'svc-pick-list' }, ...list.map((sv) => h('li', null, h('button', {
        type: 'button', class: 'btn', 'data-testid': 'svc-pick-item', 'data-id': sv.id,
        onclick: () => { done = true; m.close(); resolve(sv); },
      }, serviceName(sv, getLanguage())))),
      none ? h('li', null, h('button', {
        type: 'button', class: 'btn ghost', 'data-testid': 'svc-pick-none',
        onclick: () => { done = true; m.close(); resolve(''); },
      }, t('svc.pick.none'))) : null)));
    m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-pick-cancel', onclick: () => m.close() }, t('g.cancel'))]);
  });
}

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

export const monthName = (ym, lang = getLanguage()) => dateFormat(localeOf(lang), { month: 'long', year: 'numeric' }).format(new Date(`${ym}-01T00:00:00`));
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
  const name = planServiceName(ctx);
  if (item.status === 'approved') return t('cpl.chip.approved', { qty: itemQuantity(item), name });
  if (item.status === 'confirmed') return t('cpl.chip.waiting', { qty: itemQuantity(item) });
  return t('cpl.chip.attention', { reason: reasonText(item.reason) });
}

// An item's details, on hover: its people (names only when the settings let the companion send them), why this quantity,
// its revision.
function itemTip(ctx, item) {
  const names = planNames(ctx);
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
  // The row says how much, the tooltip where it comes from.
  const from = t('cpl.chip.from', { name: planServiceName(ctx) });
  const sum = (list, unit) => list.filter((it) => it.unit === unit && it.quantity != null).reduce((s, it) => s + it.quantity, 0);
  const out = [];
  for (const status of ['approved', 'confirmed']) {
    const list = items.filter((it) => it.status === status);
    if (!list.length) continue;
    const parts = ['day', 'month'].filter((u) => list.some((it) => it.unit === u)).map((u) => tn(`cpl.q.${u}`, sum(list, u), { qty: qty(sum(list, u)) }));
    if (list.some((it) => it.unit === 'deliverable')) parts.push(t(list.some((it) => it.quantity === 1) ? 'cpl.q.deliverable' : 'cpl.q.rest'));
    const text = status === 'approved' ? t('cpl.chip.approvedOnly', { qty: parts.join(' + ') }) : t('cpl.chip.waiting', { qty: parts.join(' + ') });
    out.push(chip(text, TONES[status], { status, title: [from, ...list.map((it) => itemTip(ctx, it))].join('\n\n') }));
  }
  for (const it of items.filter((x) => x.status === 'needs_attention')) out.push(chip(itemText(ctx, it), 'warn', { status: it.status, title: `${from}\n\n${itemTip(ctx, it)}` }));
  return h('div', { class: 'plan-chips', 'data-testid': 'plan-chips' }, ...out);
}

// ---------------------------------------------------------------- importing a plan

// Reads a plan file (`file`: a File) and keeps it; resolves to the plan kept, or null. Problems are said.
export async function importPlanFile(ctx, file) {
  if (file.size > PLAN_LIMITS.bytes) {
    toast(t('cpl.err.tooLarge'), 'bad', 8000);
    return null;
  }
  let textOf;
  try {
    textOf = await file.text();
  } catch {
    toast(t('cpl.err.read'), 'bad', 8000);
    return null;
  }
  const result = parsePlan(textOf, { today: todayIso(), settings: ctx.settings, name: file.name });
  if (!result.problems) {
    // Whose plan it is (1.75.1): the only service sending plans, or the one the user picks.
    const from = await pickService(ctx, 'receivePlan', { title: t('svc.pick.plan') });
    if (!from) return null;
    result.plan.service = from.id;
  }
  // A plan from a file: no ETag of a plan read live applies any more (1.75.2).
  if (!result.problems) ctx.planEtags = {};
  if (result.problems) {
    const p = result.problems;
    toast(`${t('cpl.err.title')} ${p.slice(0, 3).map((x) => t(x.key, { ...(x.params || {}), month: x.params?.month ? monthName(x.params.month) : '' }) + (x.path ? ` (${x.path})` : '')).join(' ')}`, 'bad', 12000);
    return null;
  }
  await store.set(store.KEYS.companionPlan, result.plan);
  ctx.companionPlan = result.plan;
  ctx.planEvents?.dispatchEvent(new Event('change'));
  toast(tn('cpl.imported', result.plan.items.length, { month: monthName(result.plan.month) }), 'ok', 6000);
  return result.plan;
}

// Purchase orders → Active: the button that imports a plan file (a service allowed to send plans). `onImported(plan)`:
// its review opens (1.74).
export function importPlanButton(ctx, { onImported = null } = {}) {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'data-testid': 'plan-file-input',
    onchange: async () => {
      const f = input.files?.[0];
      input.value = '';
      const plan = f ? await importPlanFile(ctx, f) : null;
      if (plan) onImported?.(plan);
    },
  });
  const btn = h('button', {
    type: 'button', class: 'btn', 'data-testid': 'plan-import', title: t('cpl.importTip', { name: servicesWith(ctx, 'receivePlan').map((s) => serviceName(s, getLanguage())).join(', ') }), onclick: () => input.click(),
  }, icon('upload', { size: 16 }), h('span', null, t('cpl.import')));
  return h('span', { class: 'plan-import' }, btn, input);
}

// Purchase orders → Active: the plan in use, what it holds, the items whose PO is not in the user's Talentia lists (once
// they are read: `orders`, null meanwhile), its review (`onReview()`, 1.74: ui/receipt-review.js), and removing it.
export function planBanner(ctx, { orders = null, whose = null, onReview = null } = {}) {
  const plan = planNow(ctx);
  if (!plan) return null;
  const name = planServiceName(ctx);
  const lang = getLanguage();
  // Its items on POs the view shows (1.86, lib/receipt-review.js scopePlan: other people's left out under Mine), once
  // the lists are read; those left out counted apart.
  const scoped = orders ? scopePlan(plan, {
    orders, scope: whose?.scope?.() || 'all', covering: whose?.covering?.() || [], marks: whose?.marks?.() || null, explicit: planExplicit(plan),
  }) : { shown: plan.items, others: [] };
  const count = (status) => scoped.shown.filter((it) => it.status === status).length;
  const counts = [
    count('approved') ? tn('cpl.n.approved', count('approved')) : null,
    count('confirmed') ? tn('cpl.n.waiting', count('confirmed')) : null,
    count('needs_attention') ? tn('cpl.n.attention', count('needs_attention')) : null,
  ].filter(Boolean).join(' · ') || t('cpl.n.none');
  const others = scoped.others.length ? h('span', { class: 'muted', 'data-testid': 'plan-others', title: t('cpl.othersTip') },
    ' · ', tn('cpl.n.others', scoped.others.length)) : null;
  const missing = orders ? planNotFound(plan, orders) : [];
  const byPo = new Map();
  for (const it of missing) byPo.set(`${it.company}|${it.poNumber}`, [...(byPo.get(`${it.company}|${it.poNumber}`) || []), it]);
  const remove = h('button', {
    type: 'button', class: 'btn sm ghost', 'data-testid': 'plan-remove', title: t('cpl.removeTip'),
    onclick: busyClick(async () => {
      await store.set(store.KEYS.companionPlan, null);
      ctx.companionPlan = null;
      ctx.planEtags = {};
      ctx.planEvents?.dispatchEvent(new Event('change'));
      toast(t('cpl.removed'), 'info', 5000);
    }),
  }, icon('trash', { size: 14 }), t('cpl.remove'));
  const receive = onReview && count('approved') ? h('button', {
    type: 'button', class: 'btn sm primary', 'data-testid': 'plan-review', onclick: () => onReview(),
  }, icon('truck', { size: 14 }), t('cpl.review')) : null;
  return h('div', { class: 'banner info plan-banner', 'data-testid': 'plan-banner', 'data-month': plan.month }, icon('clipboard'),
    h('div', { class: 'grow' },
      h('div', null, h('b', null, t('cpl.banner', { month: monthName(plan.month, lang), name })), ' · ',
        h('span', { 'data-testid': 'plan-counts' }, counts), others, ' · ', t('cpl.until', { day: planLastDay(plan) })),
      h('div', { class: 'muted plan-from' }, t('cpl.from', { file: plan.name || '—', at: displayDate(todayIso(new Date(plan.importedAt)), lang), generated: String(plan.generatedAt).slice(0, 10) })),
      byPo.size ? h('div', { class: 'plan-missing', 'data-testid': 'plan-not-found' }, h('b', null, t('cpl.notFound')), ' ',
        ...notFoundParts(ctx, missing, (items) => {
          const per = new Map();
          for (const it of items) per.set(`${it.company}|${it.poNumber}`, [...(per.get(`${it.company}|${it.poNumber}`) || []), it]);
          return [...per.values()].map((list) => tn('cpl.notFoundPo', list.length, { po: list[0].poNumber, company: list[0].company })).join(' · ');
        })) : null),
    h('div', { class: 'plan-actions' }, receive, remove));
}

// Plan items not in Talentia's lists (1.82), by reason, each said plainly after its POs (`label(items)`): a reason per
// group (lib/companion-plan.js notFoundReasons), from what PO Boost knows of the lists read now.
export function notFoundParts(ctx, items, label) {
  const svc = ctx.service;
  const groups = notFoundReasons(items, {
    listed: svc?.companies || [], offered: (svc?.state?.companyChoices || []).map((c) => c.code),
    closedRead: !!svc?.closedOrders && svc.closedOrders.company === svc.scope,
  });
  return groups.map((g, i) => h('span', { class: 'nf-group', 'data-testid': 'nf-reason', 'data-reason': g.reason },
    i ? ' ' : '', label(g.items), ' — ', t(`nf.${g.reason}`, { company: g.company || '' })));
}

// A PO's page: its items, each with its line (Active).
export function planBox(ctx, order) {
  const plan = planNow(ctx);
  const items = planItemsOf(plan, { company: order?.company || ctx.service?.company || '', number: order?.number });
  if (!items.length) return null;
  return h('div', { class: 'banner info plan-po', 'data-testid': 'po-plan' }, icon('clipboard'),
    h('div', { class: 'grow' }, h('div', null, h('b', null, t('cpl.banner', { month: monthName(plan.month), name: planServiceName(ctx) }))),
      h('ul', { class: 'plan-items' }, ...items.map((it) => h('li', { 'data-testid': 'po-plan-item', 'data-status': it.status },
        chip(itemText(ctx, it), TONES[it.status], { status: it.status, title: itemTip(ctx, it) }), ' ',
        h('span', { class: 'muted' }, it.lineLabel || (it.lineId ? t('cpl.line', { id: it.lineId }) : t('cpl.noLine'))))))));
}

// ---------------------------------------------------------------- the snapshot

// Reports: the card that exports the snapshot for the companion (its file exchange on). Every PO of the service's
// scope is read from Talentia when it exports (1.76.2: whoever raised it, whatever the lists PO Boost holds or show).
export function companionExportCard(ctx, { service = null } = {}) {
  // Several services taking snapshots (1.75.1): the card for the one chosen, the choice above it.
  const all = servicesWith(ctx, 'sendSnapshot');
  const chosen = (service && all.find((s) => s.id === service.id)) || all[0];
  const c = companionOf(ctx, chosen);
  const connected = ctx.service.state.status === 'connected';
  // No supplier listed: nothing shared (no company listed: all of the user's, 1.74).
  const empty = !c.scope.suppliers.length;
  const btn = h('button', {
    type: 'button', class: 'btn sm primary', 'data-testid': 'rp-companion-export', disabled: !connected || empty,
    title: !connected ? t('cx.signedOut') : empty ? t('cx.emptyScope') : null,
    onclick: () => exportDialog(ctx, { service: chosen }),
  }, icon('download', { size: 14 }), t('cx.export'));
  const choice = all.length > 1 ? h('div', { class: 'rp-companion-pick' }, h('label', { for: 'rp-companion-service' }, t('svc.pick.snapshot')), pickList({
    id: 'rp-companion-service', testId: 'rp-companion-service', value: chosen.id, options: all.map((s) => ({ value: s.id, label: serviceName(s, getLanguage()) })),
    onChange: (id) => {
      const next = companionExportCard(ctx, { service: all.find((s) => s.id === id) });
      card.replaceWith(next);
      next.querySelector('#rp-companion-service')?.focus();
    },
  }).el) : null;
  const card = h('section', { class: 'card rp-card rp-companion', 'data-testid': 'rp-companion', 'data-service': chosen.id },
    h('div', { class: 'rp-head' }, h('span', { class: 'cap-icon' }, icon('upload')), h('h3', null, t('cx.title', { name: c.name }))), choice,
    h('p', { class: 'help' }, t(c.features.invoicesInSnapshot ? 'cx.textInvoices' : 'cx.text', { name: c.name })),
    h('div', { class: 'rp-meta', 'data-testid': 'rp-companion-meta' }, [
      c.scope.companies.length ? `${tn('cx.scopeCompanies', c.scope.companies.length)} (${c.scope.companies.join(', ')})` : t('org.scope.allCompanies'),
      tn('cx.scopeSuppliers', c.scope.suppliers.length), t('cx.everyPo'),
    ].join(' · ')),
    empty ? h('p', { class: 'help warn-text', 'data-testid': 'rp-companion-empty' }, t('cx.emptyScope')) : null,
    h('div', { class: 'rp-actions' }, btn));
  return card;
}

// The POs PO Boost holds now (Talentia's lists as last read for the pages): only for a company whose lists an export
// could not read in full (1.76.2).
export const heldOrders = (ctx) => {
  const svc = ctx.service;
  return svc.state.status === 'connected' ? [...(svc.orders || []), ...(svc.closedOrders?.company === svc.scope ? svc.closedOrders.orders || [] : [])] : [];
};

// The export itself, its dialog and its job (1.82): ui/export-job.js.
export { exportDialog };
