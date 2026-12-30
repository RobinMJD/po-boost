// Working with a service through its tab, in PO Boost's page (1.75, docs/companion.md): the requests the background hands
// over (a page's offer, a popup's action), the service's manifest reviewed before it is used, its receipt plan read live
// and opened in the review (ui/receipt-review.js), the results sent back (an outbox: days only), a snapshot checked then
// applied or discarded, new settings reviewed before and after. Every request goes through the service's own signed-in
// tab (lib/service-client.js); nothing is applied or sent before the user confirms here.
import { h, icon } from './dom.js';
import { openModal, toast, busyClick, confirmDialog } from './components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { todayIso, displayNumber } from '../lib/format.js';
import { allows, serviceName, serviceHost } from '../lib/services.js';
import {
  LIMITS, actionOf, actionPath, followPath, snapshotReportOf, answerTitle, actionsAllowed, scopeKey, sameScope,
  ackForSend, takesAutoReceipt, takesScopedSnapshot, AUTO_RECEIPT_OUTCOME, closedPeriodOf,
} from '../lib/service-protocol.js';
import {
  REQUEST_KEY, OFFER_BEAT_MS, OFFER_CAP_MS, serviceById, connectedServices, requestOf, outboxOf, withEntries, waitingOf, outboxCounts, acksOf,
} from '../lib/service-state.js';
import {
  viaTab, readManifest, confirmManifest, confirmedManifest, serviceTabs, siteAllowed, allowSite, disconnectSite, reachProblem, openService, reloadService, onServiceReady,
} from '../lib/service-client.js';
import { wantsPage } from '../lib/service-state.js';
import { parsePlan, manualResultsOf, withClosedPeriod } from '../lib/companion-plan.js';
import { parseOrgAddition, addLayer, composeOrg, sameSettings, newSource, layersOf } from '../lib/org-merge.js';
import { monthName } from './companion.js';
import { exportDialog } from './export-job.js';
import { EXPORT_SCHEMA, LIVE_FALLBACK_SCHEMA, SCOPED_SCHEMA } from '../lib/companion-snapshot.js';
import { problemText as orgProblemText, LAYERS_KEY } from '../views/setup.js';
import { INSECURE } from '../org.js';

const allowedOf = (service) => (f) => allows(service, f);
const nameOf = (service) => serviceName(service, getLanguage());
// A problem said plainly (EN/FR), the service's own title after it as plain text.
export function problemText(service, problem, answer = null) {
  const said = t(problem?.key || 'svc.err.other', { service: nameOf(service), status: problem?.params?.status ?? answer?.status ?? '', ...(problem?.params || {}) });
  const title = answerTitle(answer);
  return title ? `${said} (${t('svc.theySay', { service: nameOf(service), title })})` : said;
}
function problemBox(service, problem, answer, testId = 'svc-problem') {
  return h('div', { class: 'banner bad', role: 'alert', 'data-testid': testId, 'data-key': problem?.key || '' }, icon('alert'), h('div', { class: 'grow' }, problemText(service, problem, answer)));
}

// The service PO Boost cannot reach now (1.77.1: no tab of it, signed out there, or its tab not answering): what to do in
// one line and one button (Open {service}, or Reload tab), and `retry()` tried again by itself each time a tab of the
// service is ready (its page script started, its page said hello), and every 5 s for 3 minutes. `retry()` resolves to
// null once it worked (the box then turns green: Connected to {service} · ready to send, and `onReady()`), else to the
// problem now. { el, dispose() }.
export function reachBox(service, problem, { retry, onReady = null, testId = 'svc-reach' }) {
  const el = h('div', { 'data-testid': testId, role: 'status', 'aria-live': 'polite' });
  let now = problem;
  let busy = false;
  let over = false;
  const name = nameOf(service);
  const draw = () => {
    const reload = now?.key === 'svc.err.unreachable';
    const act = reload
      ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'svc-reload-tab', onclick: () => { reloadService(service); } }, icon('refresh', { size: 14 }), t('svc.reach.reload'))
      : h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'svc-open-service', onclick: () => { openService(service); } }, icon('external', { size: 14 }), t('svc.openSite', { service: name }));
    el.className = 'banner warn svc-reach';
    el.dataset.state = 'waiting';
    el.dataset.key = now?.key || '';
    el.replaceChildren(icon('alert'), h('div', { class: 'grow' },
      h('div', { 'data-testid': 'svc-reach-text' }, problemText(service, now)),
      h('div', { class: 'muted sub' }, t('svc.reach.auto', { service: name }))), act);
  };
  const stop = onServiceReady(service, () => attempt());
  const timer = setInterval(() => attempt(), 5000);
  const ends = setTimeout(() => clearInterval(timer), 3 * 60e3);
  const dispose = () => {
    over = true;
    stop();
    clearInterval(timer);
    clearTimeout(ends);
  };
  async function attempt() {
    if (busy || over || !el.isConnected) {
      if (!el.isConnected && !busy) dispose();
      return;
    }
    busy = true;
    let next;
    try {
      next = await retry();
    } catch {
      next = now;
    }
    busy = false;
    if (over) return;
    if (!next) {
      dispose();
      el.className = 'banner ok svc-reach';
      el.dataset.state = 'ready';
      el.replaceChildren(icon('checkCircle'), h('div', { class: 'grow', 'data-testid': 'svc-reach-text' }, t('svc.reach.ready', { service: name })));
      onReady?.();
      return;
    }
    // Something else than reaching it: said, no more waiting.
    if (!reachProblem(next)) {
      dispose();
      el.className = 'banner bad svc-reach';
      el.dataset.state = 'problem';
      el.dataset.key = next.key || '';
      el.replaceChildren(icon('alert'), h('div', { class: 'grow', 'data-testid': 'svc-reach-text' }, problemText(service, next)));
      return;
    }
    now = next;
    draw();
  }
  draw();
  return { el, dispose };
}
// Whether the service can be reached now: null, or the problem (its options read through its tab).
const reachNow = async (service) => (await readManifest(service)).problem || null;

// The result of an offer, back to its page (counts only); nothing for a popup's request.
export function reportResult(req, status, summary = '') {
  if (!req?.offer) return;
  stopBeat(req);
  globalThis.chrome?.runtime?.sendMessage({ kind: 'svc-result', mark: store.askerMark(), requestId: req.id, status, summary: String(summary).slice(0, 200) }).catch(() => {});
}

// An offer PO Boost still works on (1.82): what it does now ('reading', 'review', 'sending'; `done` of `total` POs), said
// to the background as it changes and every 10 s until its result (2 h at most). The background keeps the offer under
// way while it hears from it, and tells its page every 30 s at most (`progress`, lib/service-state.js offerBeat).
const beats = new Map();
export function offerStep(req, step, done = null, total = null) {
  if (!req?.offer || !req.id) return;
  let b = beats.get(req.id);
  if (!b) {
    const say = () => {
      if (Date.now() - b.since > OFFER_CAP_MS) return stopBeat(req);
      globalThis.chrome?.runtime?.sendMessage({ kind: 'svc-progress', mark: store.askerMark(), requestId: req.id, ...b.state })?.catch?.(() => {});
      return undefined;
    };
    b = { since: Date.now(), state: {}, say, timer: setInterval(() => say(), OFFER_BEAT_MS) };
    beats.set(req.id, b);
  }
  const state = { step, ...(Number.isInteger(done) && Number.isInteger(total) ? { done, total } : {}) };
  const changed = state.step !== b.state.step || state.done !== b.state.done;
  b.state = state;
  if (changed) b.say();
}
function stopBeat(req) {
  const b = beats.get(req?.id);
  if (!b) return;
  clearInterval(b.timer);
  beats.delete(req.id);
}

// ---------------------------------------------------------------- requests handed over by the background

// The request kept for this tab (an offer, a popup's action) taken once, then done. Not in the demo. Only while the data
// is still this page's (1.100): one meant for the next person waits for the page that opens on their data. One asked on
// other data than this page's (this tab reloaded after a deletion) is dropped, as its asker's work.
export async function watchServiceRequests(ctx) {
  const session = globalThis.chrome?.storage?.session;
  if (ctx.config?.org?.demo || !session) return;
  const me = (await globalThis.chrome.tabs.getCurrent().catch(() => null))?.id;
  const take = async () => {
    const req = await store.requestTurn(() => store.whileOurs(async () => {
      const kept = requestOf((await session.get(REQUEST_KEY).catch(() => ({})))?.[REQUEST_KEY]);
      if (!kept || kept.appTabId !== me || Date.now() - kept.at > 120e3) return null;
      await session.remove(REQUEST_KEY);
      return kept.mark && store.marksOurs(kept.mark) ? kept : null;
    })).catch(() => null);
    if (!req) return;
    runRequest(ctx, req).catch(() => reportResult(req, 'failed', ''));
  };
  session.onChanged.addListener((changes) => { if (changes[REQUEST_KEY]?.newValue) take(); });
  take();
}

export async function runRequest(ctx, req) {
  const service = serviceById(ctx.config?.org, req.service);
  if (!service) return reportResult(req, 'failed', '');
  // Kept under way while PO Boost works on it (1.82): reading first.
  offerStep(req, 'reading');
  // The settings' links and services' pages read again, silently (1.76): said only when something changed.
  quietSettingsCheck(ctx).catch(() => {});
  if (req.action === 'reviewPlan') return livePlan(ctx, service, req);
  if (req.action === 'sendSnapshot') return sendSnapshot(ctx, service, req);
  if (req.action === 'refreshSettings') return refreshSettings(ctx, service, req);
  if (req.action === 'sendResults') return outboxDialog(ctx, service, { tabId: req.tabId });
  if (req.action === 'checkManifest') return ensureManifest(ctx, service, { tabId: req.tabId, said: true });
  if (req.action === 'importPlanFile') {
    ctx.navigate('orders', { stage: 'active' });
    setTimeout(() => document.querySelector('[data-testid="plan-import"]')?.focus(), 400);
    toast(t('svc.importHere'), 'info', 8000);
  }
  return undefined;
}

// The settings services' pages gave read again, without asking anything (1.76; the links are read in the background since
// 1.96): at most every 30 minutes per tab, when a service's request opens PO Boost; only a change is said (a message:
// Review, once no dialog is open), shown then before it is used.
let quietAt = 0;
export async function quietSettingsCheck(ctx, { now = Date.now() } = {}) {
  const org = ctx.config?.org;
  if (!org || org.demo || now - quietAt < 30 * 60e3) return null;
  quietAt = now;
  if (!org.sources?.some((s) => s.kind === 'service' && s.url)) return null;
  const [{ readServiceLayers }, { openSetup }] = await Promise.all([import('./org-updates.js'), import('../views/setup.js')]);
  const stored = layersOf(org, (await globalThis.chrome.storage.local.get(LAYERS_KEY).catch(() => ({})))?.[LAYERS_KEY]);
  const { layers } = await readServiceLayers(org, stored);
  const read = composeOrg(layers, { insecure: INSECURE });
  if (read.problems || sameSettings(read.settings, org)) return null;
  // Said once the user is done with what they opened (a dialog clears such messages): never in the middle of a review.
  await new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (!document.querySelector('.modal-backdrop') || Date.now() - start > 30 * 60e3) {
        clearInterval(timer);
        resolve();
      }
    }, 500);
  });
  toast(t('svc.settingsNew'), 'info', 20000, {
    action: { label: t('svc.settingsReview'), testId: 'svc-settings-review', run: () => openSetup({ current: org, candidate: read.settings, candidateLayers: layers }) },
  });
  return read;
}

// ---------------------------------------------------------------- the manifest, reviewed before it is used

// The manifest in use for `service`: read now through its tab; the first one, and any new revision changing what the
// user sees or where PO Boost sends, shown before and after (Apply / Keep current); until applied, the one confirmed stays.
// Resolves to { manifest, tabId } or { problem, answer }.
export async function ensureManifest(ctx, service, { tabId = null, said = false } = {}) {
  const read = await readManifest(service, { tabId });
  if (read.problem) {
    const kept = await confirmedManifest(service);
    if (said) toast(problemText(service, read.problem, read.answer), 'bad', 10000);
    return { problem: read.problem, answer: read.answer, manifest: null, kept: kept?.manifest || null };
  }
  const tab = read.answer?.tabId ?? tabId;
  if (!read.first && !read.changes.length) {
    // Nothing visible changed: the new revision kept as it is.
    if (!read.notModified) await confirmManifest(service, { raw: read.raw, etag: read.etag });
    if (said) toast(t('svc.m.same', { service: nameOf(service), rev: read.manifest.revision }), 'info', 6000);
    return { manifest: read.manifest, tabId: tab };
  }
  const applied = await manifestReview(service, read);
  if (applied) {
    await confirmManifest(service, { raw: read.raw, etag: read.etag });
    return { manifest: read.manifest, tabId: tab };
  }
  return { manifest: read.confirmed, tabId: tab, kept: true };
}

function labelOf(v) {
  if (!v) return '—';
  if (typeof v === 'string') return v;
  if (v.en || v.fr) return v[getLanguage()] || v.en;
  if (v.label) return `${labelOf(v.label)} (${t(`svc.kind.${v.kind}`)})`;
  return JSON.stringify(v);
}

// The manifest's before/after: resolves to true (Apply) or false (Keep current, or closed).
export function manifestReview(service, read) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); m.close(); } };
    const m = openModal({ title: t(read.first ? 'svc.m.titleFirst' : 'svc.m.title', { service: nameOf(service) }), size: 'lg', testId: 'svc-manifest-review', onClose: () => { if (!done) { done = true; resolve(false); } } });
    const mf = read.manifest;
    const actions = actionsAllowed(mf, allowedOf(service));
    const sensitive = read.changes.filter((c) => c.sensitive).length;
    m.setContent(h('div', { class: 'svc-review' },
      h('p', null, t('svc.m.text', { service: nameOf(service), host: serviceHost(service) })),
      h('div', { class: 'kv' },
        h('div', { class: 'k' }, t('svc.m.rev')), h('div', { class: 'v', 'data-testid': 'svc-m-rev' }, read.confirmed ? `${read.confirmed.revision} → ${mf.revision}` : String(mf.revision)),
        mf.user?.name ? [h('div', { class: 'k' }, t('svc.m.user')), h('div', { class: 'v', 'data-testid': 'svc-m-user' }, mf.user.name)] : null,
        mf.openMonth ? [h('div', { class: 'k' }, t('svc.m.month')), h('div', { class: 'v' }, `${monthName(mf.openMonth)}${mf.closesOn ? ` · ${t('svc.m.closes', { date: mf.closesOn })}` : ''}`)] : null,
        h('div', { class: 'k' }, t('svc.m.actions')), h('div', { class: 'v', 'data-testid': 'svc-m-actions' },
          h('ul', { class: 'svc-actions' }, ...actions.map((a) => h('li', { 'data-kind': a.kind }, h('b', null, labelOf(a.label)), h('span', { class: 'muted' }, ` · ${t(`svc.kind.${a.kind}`)}`)))))),
      sensitive ? h('div', { class: 'banner bad', role: 'alert', 'data-testid': 'svc-m-sensitive' }, icon('alert'), h('span', { class: 'grow' }, tn('svc.m.sensitive', sensitive))) : null,
      read.changes.length ? h('div', null, h('h3', null, t('svc.m.changes')), h('ul', { class: 'svc-changes', 'data-testid': 'svc-m-changes' }, ...read.changes.map((c) => h('li', {
        class: c.sensitive ? 'sensitive bad-text' : '', 'data-testid': 'svc-m-change', 'data-field': c.field, 'data-sensitive': String(c.sensitive),
      }, c.sensitive ? [icon('alert', { size: 12 }), ' '] : null, h('b', null, t(`svc.m.f.${c.field}`)), c.id ? ` (${c.id})` : '', ': ', labelOf(c.before), ' → ', labelOf(c.after))))) : null,
      mf.ignored?.length ? h('p', { class: 'help', 'data-testid': 'svc-m-ignored' }, tn('svc.m.ignored', mf.ignored.length)) : null));
    m.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-m-keep', onclick: () => finish(false) }, t('setup.keep')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-m-apply', onclick: () => finish(true) }, icon('check', { size: 16 }), t('setup.apply')),
    ]);
  });
}

// ---------------------------------------------------------------- the receipt plan, read live

// `closedPeriod` ({ month, closedOn }, 1.90): the user chose "Continue anyway" on a month the service says is closed; the
// plan is asked with acknowledgeClosedPeriod=true, for this review only (keepPlan).
async function livePlan(ctx, service, req, { closedPeriod = null } = {}) {
  const got = await ensureManifest(ctx, service, { tabId: req.tabId });
  if (!got.manifest) {
    if (got.problem && failDialog(service, got.problem, got.answer, { again: () => runRequest(ctx, req), req })) return undefined;
    return reportResult(req, got.problem ? 'failed' : 'cancelled', '');
  }
  const action = actionOf(got.manifest, 'reviewPlan', allowedOf(service));
  if (!action) {
    toast(t('svc.notOffered', { service: nameOf(service) }), 'bad', 8000);
    return reportResult(req, 'failed', '');
  }
  const month = req.month || got.manifest.openMonth || todayIso().slice(0, 7);
  // Its scope (1.76): a person, a PO, a PO line, or the whole list; only with the parameters the service's endpoint lists.
  const scope = req.scope || {};
  const path = actionPath(action, { month, scope, acknowledgeClosedPeriod: !!closedPeriod });
  if (!path) {
    toast(t('svc.notOffered', { service: nameOf(service) }), 'bad', 8000);
    return reportResult(req, 'failed', '');
  }
  // The plan's ETag (1.75.2): this service's only, kept with the very plan it read, for its month and scope (1.76;
  // cleared when the plan kept changes: a file, another tab, removed). A 304 counts only for an ETag sent, with that plan
  // still kept; otherwise the plan is read again in full, once.
  const kept = planEtagOf(ctx, service, month, scope);
  let answer = await viaTab(service, { method: 'GET', path, max: LIMITS.plan, etag: kept }, { tabId: got.tabId });
  if (!answer.problem && answer.status === 304 && !(kept && planEtagOf(ctx, service, month, scope) === kept)) {
    answer = await viaTab(service, { method: 'GET', path, max: LIMITS.plan }, { tabId: got.tabId });
    if (!answer.problem && answer.status === 304) answer = { ...answer, problem: { key: 'svc.err.planMissing' } };
  }
  if (answer.problem) {
    // A month closed that the service lets this user receive in anyway (1.90): Continue anyway offered, for this month's
    // receipts only (they are dated today); a month not open yet, or not overridable, as before.
    const closed = closedPeriod ? null : closedPeriodOf(answer);
    if (closed && closed.month === month && month === todayIso().slice(0, 7)) {
      closedDialog(service, answer, closed, { req, go: () => livePlan(ctx, service, req, { closedPeriod: closed }).catch(() => reportResult(req, 'failed', '')) });
      return undefined;
    }
    if (failDialog(service, answer.problem, answer, { again: () => runRequest(ctx, req), req })) return undefined;
    return reportResult(req, 'failed', '');
  }
  if (answer.status === 304 && closedPeriod) {
    // The plan kept is the month's (the ETag is the same with the flag): received anyway too, its warning from the
    // refusal's close date (a 304 has no `override`).
    await keepPlan(ctx, withClosedPeriod(ctx.companionPlan, closedPeriod));
  }
  if (answer.status !== 304) {
    const at = new Date().toTimeString().slice(0, 5);
    const read = parsePlan(answer.text || '', { today: todayIso(), settings: ctx.settings, name: t('svc.planSource', { time: at }), closedPeriod: overrideOf(answer, closedPeriod) });
    if (read.problems) {
      toast(`${t('cpl.err.title')} ${read.problems.slice(0, 3).map((x) => t(x.key, { ...(x.params || {}), month: x.params?.month ? monthName(x.params.month) : '' })).join(' ')}`, 'bad', 12000);
      return reportResult(req, 'failed', '');
    }
    // The plan of this service (1.75.1): its review, names and results are this service's, never another's. Its scope
    // and the person's name the page gave (1.76), for the review's title.
    read.plan.service = service.id;
    read.plan.scope = scope;
    // Read live (1.82): read again by itself after a receipt (refreshKeptPlan). A file's plan never is.
    read.plan.live = true;
    if (scope.personId && req.label) read.plan.scopeLabel = req.label;
    ctx.planEtags = {};
    if (answer.etag) ctx.planEtags[service.id] = { month, scope: scopeKey(scope), etag: answer.etag, plan: planKey(read.plan) };
    await keepPlan(ctx, read.plan);
  }
  // Purchase orders → Active opens the review once its lists are read (views/orders.js).
  ctx.pendingReview = { service, scope, tabId: answer.tabId, request: req, manifest: got.manifest };
  ctx.navigate('orders', { stage: 'active' });
  ctx.planEvents?.dispatchEvent(new Event('review'));
  return undefined;
}

// The plan kept read again from its service when the user asks (1.79.1: a review's "Refresh the plan"), through its tab
// as PO Boost reaches it (1.77.1): { plan } once kept (its service, scope and person's name kept), else { problem, answer }
// (a tab not reached: the review offers Open {service} and tries again by itself).
export async function readPlanLive(ctx, service, plan, { tabId = null } = {}) {
  const got = await ensureManifest(ctx, service, { tabId });
  if (!got.manifest) return { problem: got.problem || { key: 'svc.err.noTab' }, answer: got.answer };
  const action = actionOf(got.manifest, 'reviewPlan', allowedOf(service));
  const path = action ? actionPath(action, { month: plan.month, scope: plan.scope || {}, acknowledgeClosedPeriod: !!plan.override?.closedPeriod }) : null;
  if (!path) return { problem: { key: 'svc.notOffered' } };
  const answer = await viaTab(service, { method: 'GET', path, max: LIMITS.plan }, { tabId: got.tabId ?? tabId });
  if (answer.problem) return { problem: answer.problem, answer };
  const read = parsePlan(answer.text || '', { today: todayIso(), settings: ctx.settings, name: t('svc.planSource', { time: new Date().toTimeString().slice(0, 5) }), closedPeriod: overrideOf(answer, plan.override) });
  if (read.problems) return { problem: { key: read.problems[0].key, params: read.problems[0].params || {} } };
  Object.assign(read.plan, { service: service.id, scope: plan.scope || {}, live: true });
  if (plan.scopeLabel) read.plan.scopeLabel = plan.scopeLabel;
  ctx.planEtags = {};
  if (answer.etag) ctx.planEtags[service.id] = { month: plan.month, scope: scopeKey(plan.scope || {}), etag: answer.etag, plan: planKey(read.plan) };
  await keepPlan(ctx, read.plan);
  return { plan: read.plan };
}

// The plan kept, read again from its service after a receipt (1.82): only a plan read live from a service's tab, for its
// month and scope, with its ETag (nothing changed: nothing done). Quiet: no dialog, no message; not reached, signed out or
// refused, the plan stays as kept. One read at a time; asked again meanwhile, once more after it.
// `fresh` (1.83, a PO page's Refresh): read without its ETag (never a 304 from what was kept); resolves to null once read,
// else to what kept it from being read (a text), the plan kept as it was.
let refreshing = null;
let refreshAgain = false;
let againFresh = false;
export function refreshKeptPlan(ctx, { fresh = false } = {}) {
  if (refreshing) {
    refreshAgain = true;
    againFresh ||= fresh;
    return refreshing;
  }
  againFresh = fresh;
  refreshing = (async () => {
    let said = null;
    try {
      do {
        refreshAgain = false;
        const live = againFresh;
        againFresh = false;
        const out = await refreshOnce(ctx, { fresh: live });
        if (live) said = typeof out === 'string' ? out : null;
      } while (refreshAgain);
    } finally {
      refreshing = null;
    }
    return said;
  })();
  return refreshing;
}
async function refreshOnce(ctx, { fresh = false } = {}) {
  const plan = ctx.companionPlan;
  if (!plan?.live || !plan.service) return false;
  const service = connectedServices(ctx.config?.org).find((s) => s.id === plan.service);
  if (!service || !allows(service, 'receivePlan')) return false;
  const kept = await confirmedManifest(service).catch(() => null);
  const action = kept ? actionOf(kept.manifest, 'reviewPlan', allowedOf(service)) : null;
  const scope = plan.scope || {};
  const path = action ? actionPath(action, { month: plan.month, scope, acknowledgeClosedPeriod: !!plan.override?.closedPeriod }) : null;
  if (!path) return false;
  const asked = planKey(plan);
  const etag = fresh ? null : planEtagOf(ctx, service, plan.month, scope);
  const answer = await viaTab(service, { method: 'GET', path, max: LIMITS.plan, etag }).catch((err) => ({ problem: { key: 'svc.err.other', params: { status: err?.message || '' } } }));
  const missed = (text) => t('pd.refresh.plan', { service: nameOf(service), error: text });
  if (answer.problem) return missed(problemText(service, answer.problem, answer));
  if (answer.status === 304 || planKey(ctx.companionPlan) !== asked) return false;
  const read = parsePlan(answer.text || '', { today: todayIso(), settings: ctx.settings, name: t('svc.planSource', { time: new Date().toTimeString().slice(0, 5) }), closedPeriod: overrideOf(answer, plan.override) });
  if (read.problems) return missed(t(read.problems[0].key, read.problems[0].params || {}));
  Object.assign(read.plan, { service: service.id, scope, live: true, ...(plan.scopeLabel ? { scopeLabel: plan.scopeLabel } : {}) });
  ctx.planEtags = {};
  if (answer.etag) ctx.planEtags[service.id] = { month: plan.month, scope: scopeKey(scope), etag: answer.etag, plan: planKey(read.plan) };
  await keepPlan(ctx, read.plan).catch(() => {});
  return true;
}

// After a receipt entered by hand (1.82, views/po-details.js): when the plan kept (read from a service) has approved items
// on the lines received, "Tell {service} about this receipt", offered for a while. Taken: acknowledged like the review's
// (its number read back in Talentia, never guessed; days only), queued, then sent. Never by itself.
export function offerTell(ctx, order, r) {
  if (r?.outcome !== 'booked' || !r.day) return false;
  const plan = ctx.companionPlan;
  const service = plan?.service ? connectedServices(ctx.config?.org).find((s) => s.id === plan.service) : null;
  if (!service || !allows(service, 'sendReceipts')) return false;
  const results = manualResultsOf(plan, order, { taken: r.taken, date: r.day });
  if (!results.length) return false;
  const name = nameOf(service);
  toast(t('svc.tell.offer', { service: name, po: order.number }), 'info', 30000, {
    action: {
      testId: 'svc-tell', label: t('svc.tell.button', { service: name }),
      run: async () => {
        // The leave warning until it is kept (1.93.1); counted apart from ctx.sending, which another receipt may use.
        ctx.telling = (ctx.telling || 0) + 1;
        const out = await afterReview(ctx, { service, results, date: r.day, send: true }).finally(() => { ctx.telling--; });
        if (out.sent > 0 && !out.stop && !out.problems) toast(t('svc.tell.done', { service: name }), 'ok', 6000);
        else if (!out.entries?.length) toast(t('svc.tell.noNumber', { po: order.number }), 'bad', 10000);
        else if (out.stop) toast(`${problemText(service, out.stop, out.answer)} ${t('svc.tell.kept', { service: name })}`, 'bad', 12000);
        else toast(t('svc.tell.refused', { service: name }), 'bad', 12000);
      },
    },
  });
  return true;
}

// The plan in use from now on (ctx), kept in this browser too; a closed month received anyway (1.90) never is: it is for
// the review where the user chose "Continue anyway" only (forgetClosedPeriod), never another tab's nor a later load's.
async function keepPlan(ctx, plan) {
  ctx.companionPlan = plan;
  if (!plan?.override) await store.set(store.KEYS.companionPlan, plan);
  ctx.planEvents?.dispatchEvent(new Event('change'));
}
// That plan forgotten once its review is closed (1.90): the plan kept in this browser (if any) back in use, and the next
// review asks the service again, as usual.
export async function forgetClosedPeriod(ctx) {
  if (!ctx.companionPlan?.override) return;
  const kept = await store.get(store.KEYS.companionPlan, null).catch(() => null);
  if (!ctx.companionPlan?.override) return;
  ctx.companionPlan = kept?.override ? null : kept;
  ctx.planEtags = {};
  ctx.planEvents?.dispatchEvent(new Event('change'));
}
// The close date a plan received anyway is warned with (1.90): the one the user saw on the refusal (`chosen`), else the
// answer's own `override` (its `warning` text is never shown: PO Boost says it in its own words); null when not chosen.
function overrideOf(answer, chosen) {
  if (!chosen?.closedOn && !chosen?.closedPeriod) return null;
  const said = answer?.json?.override;
  const on = chosen.closedOn || (said?.closedPeriod === true ? said.closedOn : null);
  return on ? { closedOn: String(on) } : null;
}

// A plan kept, as one key: its service, its scope (1.76), when it was taken and made (one plan from another).
export const planKey = (plan) => (plan ? `${plan.service ?? '?'}|${scopeKey(plan.scope)}|${plan.importedAt ?? ''}|${plan.generatedAt ?? ''}|${plan.month ?? ''}` : '');
// The ETag `service` gave for the plan kept now, for `month` and `scope` (1.76), or null: only while that very plan is
// kept, and is its.
export function planEtagOf(ctx, service, month, scope = {}) {
  const e = ctx.planEtags?.[service.id];
  const plan = ctx.companionPlan;
  if (!e || !plan || plan.service !== service.id || plan.month !== month || e.month !== month || e.plan !== planKey(plan)) return null;
  if (e.scope !== scopeKey(scope) || !sameScope(plan.scope, scope)) return null;
  return e.etag || null;
}

// A request that could not be made. Only reaching the service is missing (1.77.1, `again`): the dialog waits for its tab
// (reachBox), then closes and does it again by itself; closed before, the request is over (failed).
function failDialog(service, problem, answer, { again = null, req = null } = {}) {
  const m = openModal({ title: nameOf(service), size: 'sm', testId: 'svc-fail' });
  if (again && reachProblem(problem)) {
    let ready = false;
    const box = reachBox(service, problem, { retry: () => reachNow(service), onReady: () => { ready = true; setTimeout(() => { m.close(); again(); }, 600); } });
    m.setContent(box.el);
    m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-fail-close', onclick: () => m.close() }, t('g.cancel'))]);
    const close = m.close.bind(m);
    m.close = () => {
      box.dispose();
      if (!ready) reportResult(req, 'failed', '');
      close();
    };
    return true;
  }
  m.setContent(problemBox(service, problem, answer));
  m.setFooter([
    reachProblem(problem)
      ? h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-open-site', onclick: () => { openService(service); m.close(); } }, icon('external', { size: 16 }), t('svc.openSite', { service: nameOf(service) })) : null,
    h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-fail-close', onclick: () => m.close() }, t('g.close')),
  ]);
  return false;
}

// A plan refused because its month is closed, the service letting the user go on anyway (1.90): its message, and
// "Continue anyway" beside Close (its popup says what it does); the warning before going on. Closed: the request failed.
function closedDialog(service, answer, closed, { req, go }) {
  let going = false;
  const m = openModal({ title: nameOf(service), size: 'sm', testId: 'svc-fail', onClose: () => { if (!going) reportResult(req, 'failed', ''); } });
  m.setContent(h('div', null, problemBox(service, answer.problem, answer)));
  const warn = () => h('div', { class: 'banner warn', role: 'alert', 'data-testid': 'svc-closed-warning' }, icon('alert'),
    h('div', { class: 'grow' }, t('svc.closed.warning', { date: closed.closedOn })));
  const proceed = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'svc-continue-anyway',
    'data-tip': t('svc.closed.tip', { date: closed.closedOn }), 'data-tip-title': t('svc.closed.continue'), 'data-tip-tone': 'warn', 'data-tip-delay': '2000',
    onclick: () => {
      // The warning first, then on as usual.
      m.setContent(h('div', null, problemBox(service, answer.problem, answer), warn()));
      m.setFooter([
        h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-fail-close', onclick: () => m.close() }, t('g.cancel')),
        h('button', {
          type: 'button', class: 'btn primary', 'data-testid': 'svc-closed-go',
          onclick: () => { going = true; m.close(); go(); },
        }, t('svc.closed.go')),
      ]);
      m.el.querySelector('[data-testid="svc-closed-go"]')?.focus();
    },
  }, t('svc.closed.continue'));
  m.setFooter([
    h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-fail-close', onclick: () => m.close() }, t('g.close')),
    proceed,
  ]);
}

// The review's service part (ui/receipt-review.js): the results Talentia confirmed, as acknowledgments, queued; sent at
// once when the user kept "Send results to {service}" ticked. Resolves to what to say: { sent, kept, problem }.
export async function afterReview(ctx, { service, tabId = null, results, date, send = true, blocked = false, onReceiptNos = null }) {
  const receiptNos = new Map();
  for (const r of results.filter((x) => x.outcome === 'received')) {
    const key = `${r.row.item.company}|${r.row.item.poNumber}`;
    if (receiptNos.has(key)) continue;
    // Talentia's history read again: the receipt's number (the latest of that day), never guessed.
    try {
      const base = r.group?.order || r.row.order || null;
      // A final receipt (1.77): the PO has left the receipts list; its history is read from the list of POs received
      // (Talentia's "Réceptionnés", where it then shows), else as it was listed.
      let history = null;
      if (base && r.final) history = await ctx.service.orderHistory({ ...base, source: 'received', status: '3' }).catch(() => null);
      if (!history) history = base ? await ctx.service.orderHistory(base) : null;
      const same = (history?.receipts || []).filter((x) => x.day === date).map((x) => Number(x.n)).filter(Number.isFinite);
      if (same.length) receiptNos.set(key, Math.max(...same));
    } catch { /* left out: its number is not known */ }
  }
  onReceiptNos?.(receiptNos);
  const talentiaUser = ctx.service.state.requester || ctx.service.state.user?.login || ctx.service.state.user?.userId || '';
  // POs received automatically (1.79): said to a service that takes it (its manifest as confirmed for this review).
  const autoReceipt = takesAutoReceipt((await confirmedManifest(service).catch(() => null))?.manifest);
  const entries = await acksOf({ results, service: service.id, date, receiptNos, talentiaUser, blocked, autoReceipt });
  await store.update(store.KEYS.serviceOutbox, (v) => withEntries(v, entries), []).catch(() => {});
  if (!entries.length) return { sent: 0, kept: 0, entries };
  if (!send) return { sent: 0, kept: entries.length, entries };
  const out = await sendEntries(ctx, service, entries.map((e) => e.key), { tabId });
  return { ...out, entries: out.done?.length ? out.done : entries };
}

// The entries `keys` of the outbox sent to `service` through its tab, one at a time: sent (201, 200 a replay), a problem
// kept with the entry (409, 403, 404, 400: dropped only when the user asks), or a stop (sign in, acting as someone, too
// many requests, no tab: those left waiting). Resolves to { sent, problems, stop }.
// The service's refusals of one result, kept with it until the user drops it (1.77: the final receipts' too).
export const KEPT_PROBLEMS = Object.freeze(['svc.err.conflict', 'svc.err.ownWork', 'svc.err.poUnknown', 'svc.err.schema',
  'svc.err.poClosed', 'svc.err.finalNotCancellable', 'svc.err.finalInvalid', 'svc.err.finalMismatch', 'svc.err.autoConflict', 'svc.err.autoInvalid', 'svc.err.autoKnown']);
// An `auto_receipt` refused (1.79, tracker 0.34.0): a different result kept there for that line (409), or its details
// refused (any 400); said plainly, kept, never sent again by itself.
export function autoProblemOf(entry, answer) {
  if (entry?.body?.outcome !== AUTO_RECEIPT_OUTCOME || !answer?.problem) return answer?.problem || null;
  if (answer.problem.key === 'svc.err.conflict') return { ...answer.problem, key: 'svc.err.autoConflict' };
  if (answer.status === 400) return { ...answer.problem, key: 'svc.err.autoInvalid' };
  return answer.problem;
}
// Counted as under way until what was answered is recorded (1.100): this page waits for it before starting again locked.
export async function sendEntries(ctx, service, keys, options = {}) {
  ctx.telling = (ctx.telling || 0) + 1;
  try {
    return await sendInTurn(ctx, service, keys, options);
  } finally {
    ctx.telling -= 1;
  }
}
async function sendInTurn(ctx, service, keys, { tabId = null }) {
  const got = await ensureManifest(ctx, service, { tabId });
  const action = got.manifest ? actionOf(got.manifest, 'sendReceipts', allowedOf(service)) : null;
  if (!action) return { sent: 0, problems: 0, stop: got.problem || { key: 'svc.notOfferedKey' }, answer: got.answer };
  const all = outboxOf(await store.get(store.KEYS.serviceOutbox, []));
  let sent = 0;
  let problems = 0;
  let stop = null;
  let stopAnswer = null;
  for (const key of keys) {
    const entry = all.find((e) => e.key === key && e.status !== 'sent');
    if (!entry) continue;
    // An `auto_receipt` (1.79) only to a service that takes it: left waiting otherwise (its manifest changed since).
    if (entry.body?.outcome === AUTO_RECEIPT_OUTCOME && !takesAutoReceipt(got.manifest)) continue;
    const answer = await viaTab(service, {
      // A final receipt's `final` only where the service takes it (1.77).
      method: 'POST', path: action.path, body: { json: ackForSend(entry, got.manifest) }, idempotencyKey: entry.key, max: LIMITS.manifest,
      post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders },
    }, { tabId: got.tabId ?? tabId });
    if (answer.problem) answer.problem = autoProblemOf(entry, answer);
    if (!answer.problem) {
      Object.assign(entry, { status: 'sent', sentAt: Date.now(), problem: null });
      sent += 1;
    } else if (KEPT_PROBLEMS.includes(answer.problem.key)) {
      // Kept with its reason (and, 1.77, the arguments it says: a PO, a day, a receipt's number), never sent again by itself.
      Object.assign(entry, { status: 'problem', problem: answer.problem.key, problemParams: answer.problem.params || null });
      problems += 1;
    } else {
      stop = answer.problem;
      stopAnswer = answer;
      break;
    }
  }
  const done = all.filter((e) => keys.includes(e.key));
  await store.update(store.KEYS.serviceOutbox, (v) => withEntries(v, done), []).catch(() => {});
  ctx.planEvents?.dispatchEvent(new Event('outbox'));
  // The service knows of these receipts now: its plan kept, read again (1.82).
  if (sent) refreshKeptPlan(ctx).catch(() => {});
  return { sent, problems, stop, answer: stopAnswer, done };
}

// What the results sent hold, for the page that offered them: counts only.
export function resultSummary(entries) {
  const c = outboxCounts(entries);
  return [tn('svc.sum.receipts', c.receipts), tn('svc.sum.days', c.days, { qty: displayNumber(c.days, 'en') })].join(' · ');
}

// ---------------------------------------------------------------- the results waiting to send

// The results waiting for `service`, sent on request. Its tab not reached (1.77.1): said at once, with Open {service} (or
// Reload tab), and tried again by itself as its tab gets ready: green then, Connected to {service} · ready to send; sent
// by itself when Send was already clicked.
export function outboxDialog(ctx, service, { tabId = null } = {}) {
  const m = openModal({ title: t('svc.ob.title', { service: nameOf(service) }), size: 'md', testId: 'svc-outbox' });
  // Its connection: what reachBox says while the service is not reached, the line saying it is once it is.
  const conn = h('div', { 'data-testid': 'svc-ob-conn' });
  let reach = null;
  let armed = false;
  let sending = false;
  const close = m.close.bind(m);
  m.close = () => {
    reach?.dispose();
    close();
  };
  const waitingNow = async () => outboxOf(await store.get(store.KEYS.serviceOutbox, [])).filter((e) => e.service === service.id && e.status === 'waiting');
  function waitFor(problem) {
    reach?.dispose();
    reach = reachBox(service, problem, {
      testId: 'svc-ob-reach',
      retry: async () => {
        if (!armed) return reachNow(service);
        // Send was clicked: sent now, by itself.
        const out = await send();
        if (out.stop && reachProblem(out.stop)) return out.stop;
        draw(said(out));
        return null;
      },
      onReady: () => { armed = false; },
    });
    conn.replaceChildren(reach.el);
  }
  const said = (out) => (out.stop ? problemBox(service, out.stop, out.answer, 'svc-ob-stop')
    : h('div', { class: `banner ${out.problems ? 'warn' : 'ok'}`, 'data-testid': 'svc-ob-done' }, icon(out.problems ? 'alert' : 'checkCircle'),
      h('span', { class: 'grow' }, t('svc.ob.sent', { service: nameOf(service), n: out.sent }), out.problems ? ` ${tn('svc.ob.problems', out.problems)}` : '')));
  async function send() {
    sending = true;
    try {
      return await sendEntries(ctx, service, (await waitingNow()).map((e) => e.key), { tabId });
    } finally {
      sending = false;
    }
  }
  const draw = async (note = null) => {
    const list = outboxOf(await store.get(store.KEYS.serviceOutbox, [])).filter((e) => e.service === service.id && e.status !== 'sent');
    const waiting = list.filter((e) => e.status === 'waiting');
    const withProblems = list.filter((e) => e.status === 'problem');
    const c = outboxCounts(waiting);
    m.setContent(h('div', { class: 'svc-outbox' },
      h('p', null, t('svc.ob.text', { service: nameOf(service) })),
      waiting.length ? conn : null,
      note,
      waiting.length ? h('p', { 'data-testid': 'svc-ob-counts' }, [tn('svc.sum.receipts', c.receipts), tn('rpr.t.lines', c.lines), tn('svc.sum.days', c.days, { qty: displayNumber(c.days, getLanguage()) }),
        c.feedback ? tn('svc.ob.feedback', c.feedback) : null].filter(Boolean).join(' · ')) : h('p', { class: 'muted', 'data-testid': 'svc-ob-none' }, t('svc.ob.none')),
      withProblems.length ? h('ul', { class: 'svc-ob-problems', 'data-testid': 'svc-ob-problems' }, ...withProblems.map((e) => h('li', { 'data-testid': 'svc-ob-problem', 'data-key': e.problem },
        h('span', null, `PO ${e.body.poNumber}${e.body.talentiaReceiptNo ? ` · ${t('svc.ob.receiptNo', { n: e.body.talentiaReceiptNo })}` : ''}: `, t(e.problem, { service: nameOf(service), po: '—', on: '—', receiptNo: '—', ...(e.problemParams || {}) })), ' ',
        h('button', {
          type: 'button', class: 'btn sm ghost', 'data-testid': 'svc-ob-drop',
          onclick: async () => { await store.update(store.KEYS.serviceOutbox, (v) => outboxOf(v).filter((x) => x.key !== e.key), []); ctx.planEvents?.dispatchEvent(new Event('outbox')); draw(); },
        }, t('svc.ob.drop'))))) : null));
    if (!waiting.length) {
      reach?.dispose();
      conn.replaceChildren();
    }
    m.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-ob-close', onclick: () => m.close() }, t('g.close')),
      waiting.length ? h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'svc-ob-send',
        onclick: busyClick(async () => {
          if (sending) return;
          const out = await send();
          // Not reached: waited for, then sent by itself.
          if (out.stop && reachProblem(out.stop)) {
            armed = true;
            waitFor(out.stop);
            draw();
            return;
          }
          reach?.dispose();
          conn.replaceChildren();
          draw(said(out));
        }),
      }, icon('send', { size: 16 }), tn('svc.ob.send', waiting.length)) : null,
    ]);
  };
  draw();
  // Its tab checked at once (its options read): not reached, said before anything is clicked.
  waitingNow().then(async (waiting) => {
    if (!waiting.length) return;
    const problem = await reachNow(service);
    if (!m.open || armed) return;
    if (problem && reachProblem(problem)) waitFor(problem);
    else if (!problem) conn.replaceChildren(h('div', { class: 'banner ok svc-reach', 'data-testid': 'svc-ob-reach', 'data-state': 'ready' }, icon('checkCircle'),
      h('div', { class: 'grow', 'data-testid': 'svc-reach-text' }, t('svc.reach.ready', { service: nameOf(service) }))));
  }).catch(() => {});
  return m;
}

// The services with results waiting (for a banner): [{ service, entries }].
export async function waitingResults(ctx) {
  const list = outboxOf(await store.get(store.KEYS.serviceOutbox, []).catch(() => []));
  return connectedServices(ctx.config?.org).filter((s) => allows(s, 'sendReceipts')).map((s) => ({ service: s, entries: waitingOf(list, s.id) })).filter((x) => x.entries.length);
}

// ---------------------------------------------------------------- a snapshot, checked then applied

// The POs a scoped snapshot is asked for: [{ po, company? }] (empty: none it can be).
export function snapshotAsk(req) {
  const scope = req?.scope || {};
  if (scope.personId) return Array.isArray(req.pos) ? req.pos.slice(0, 10) : [];
  if (scope.po && !scope.line) return [{ po: String(scope.po), ...(scope.company ? { company: String(scope.company) } : {}) }];
  return [];
}

async function sendSnapshot(ctx, service, req) {
  const got = await ensureManifest(ctx, service, { tabId: req.tabId });
  if (!got.manifest) {
    if (got.problem && failDialog(service, got.problem, got.answer, { again: () => runRequest(ctx, req), req })) return undefined;
    return reportResult(req, got.problem ? 'failed' : 'cancelled', '');
  }
  const action = actionOf(got.manifest, 'sendSnapshot', allowedOf(service));
  if (!action) {
    toast(t('svc.notOffered', { service: nameOf(service) }), 'bad', 8000);
    return reportResult(req, 'failed', '');
  }
  // Only some POs (1.82, `scopedSnapshot` in its manifest): a PO, or a person's POs as that tab's hello gave them; a
  // scope it cannot be (a PO line, a person without POs said) said, never the whole list sent instead.
  const scoped = takesScopedSnapshot(got.manifest);
  const ask = scoped && scopeKey(req.scope) ? snapshotAsk(req) : null;
  if (ask && !ask.length) {
    toast(t('svc.snap.noScope', { service: nameOf(service) }), 'bad', 10000);
    return reportResult(req, 'failed', 'scope');
  }
  if (!(await listsRead(ctx))) {
    toast(t('cx.signedOut'), 'bad', 8000);
    return reportResult(req, 'failed', '');
  }
  // Every PO of the service's scope, read from Talentia by the export itself (1.76.2).
  let finished = false;
  const end = (status, summary = '') => {
    if (finished) return;
    finished = true;
    reportResult(req, status, summary);
  };
  return exportDialog(ctx, {
    // Export schema 1.3 (each PO's autoReceipt, 1.79) only to a service that takes it; 1.2 otherwise, as before.
    // Export schema 1.4 (1.82: its `readAt`s, a scoped send's POs) only to a service listing `scopedSnapshot`.
    service, schema: scoped ? SCOPED_SCHEMA : takesAutoReceipt(got.manifest) ? EXPORT_SCHEMA : LIVE_FALLBACK_SCHEMA, ask, onEnd: (status) => end(status),
    // Its page told PO Boost still works on it (1.82): reading (so many POs of so many), then the review, then sending.
    onProgress: (p) => offerStep(req, 'reading', p?.done, p?.total),
    onDoc: (doc, m, text) => {
      let dryRun = null;
      offerStep(req, 'review');
      // Sent to the service: said so meanwhile, back to the review after.
      const sending = async (run) => {
        offerStep(req, 'sending');
        try {
          return await run();
        } finally {
          if (!finished) offerStep(req, 'review');
        }
      };
      m.setTitle(t('svc.snap.title', { service: nameOf(service) }));
      // Closed: the dry run discarded, nothing applied. One still on its way is discarded as it arrives.
      let closed = false;
      const discard = async () => {
        if (!dryRun?.id) return;
        const path = followPath(action, 'discard', dryRun.id);
        const id = dryRun.id;
        dryRun = null;
        if (path) await viaTab(service, { method: 'POST', path, post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders } }, { tabId: got.tabId });
        return id;
      };
      const close = m.close.bind(m);
      m.close = () => {
        closed = true;
        reach?.dispose();
        if (dryRun) discard();
        end('cancelled');
        close();
      };
      const counts = [tn('cx.n.pos', doc.pos.length), tn('cx.n.lines', doc.lines.length), tn('cx.n.receipts', doc.receipts.length), doc.invoices ? tn('cx.n.invoices', doc.invoices.length) : null].filter(Boolean).join(' · ');
      m.setContent(h('div', { class: 'svc-snap', 'data-testid': 'svc-snap-what' },
        h('p', null, t('svc.snap.what', { service: nameOf(service) })),
        h('p', { 'data-testid': 'svc-snap-counts' }, h('b', null, counts)),
        doc.scope?.pos?.length ? h('p', { 'data-testid': 'svc-snap-scope' }, t('svc.snap.scope', { pos: doc.scope.pos.map((x) => `${x.po} (${x.company})`).join(', ') })) : null,
        h('p', { class: 'help' }, t('svc.snap.fields'))));
      // While it is sent, only Cancel closes the dialog (not Escape, ✕ or a click outside).
      const post = async () => {
        m.setDismissible(false);
        const answer = await sending(() => viaTab(service, {
          method: 'POST', path: action.path, max: LIMITS.body, body: { file: { name: 'companion-snapshot.json', text } },
          post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders },
        }, { tabId: got.tabId }));
        m.setDismissible(true);
        if (closed && !answer.problem) {
          dryRun = snapshotReportOf(answer.json);
          await discard();
        }
        return answer;
      };
      let reach = null;
      const sendBtn = h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-send',
        onclick: busyClick(async () => {
          const answer = await post();
          if (closed) return;
          // Its tab not reached (1.77.1): waited for, then sent by itself.
          if (reachProblem(answer.problem)) {
            reach?.dispose();
            reach = reachBox(service, answer.problem, {
              retry: async () => {
                const again = await post();
                if (closed) return null;
                if (again.problem) return again.problem;
                dryRun = snapshotReportOf(again.json);
                setTimeout(() => showDryRun(), 600);
                return null;
              },
            });
            m.setContent(h('div', { class: 'svc-snap' }, reach.el));
            return;
          }
          if (answer.problem) {
            m.setContent(problemBox(service, answer.problem, answer));
            m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-close', onclick: () => { end('failed'); close(); } }, t('g.close'))]);
            return;
          }
          dryRun = snapshotReportOf(answer.json);
          showDryRun();
        }),
      }, icon('send', { size: 16 }), t('svc.snap.send'));
      m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-snap-cancel', onclick: () => m.close() }, t('g.cancel')), sendBtn]);

      function reportBox(r, testId) {
        const n = r.counts;
        const row = (k, v) => [h('div', { class: 'k' }, t(`svc.snap.k.${k}`)), h('div', { class: 'v', 'data-testid': `svc-snap-${k}` }, v)];
        return h('div', { class: 'kv svc-snap-report', 'data-testid': testId },
          ...row('pos', t('svc.snap.v.pos', { created: n.posCreated, updated: n.posUpdated, unchanged: n.posUnchanged })),
          ...row('lines', t('svc.snap.v.lines', { added: n.linesAdded, updated: n.linesUpdated, removed: n.linesRemoved })),
          ...row('receipts', t('svc.snap.v.receipts', { added: n.receiptsAdded, updated: n.receiptsUpdated, missing: n.receiptsMissing })),
          ...row('flagged', String(n.receiptsFlagged)), ...row('proposals', String(n.proposals)), ...row('closedMonthFills', String(n.closedMonthFills)),
          ...row('suppliersCreated', String(n.suppliersCreated)),
          ...(r.outside.length ? row('outside', r.outside.join(', ')) : []));
      }
      function showDryRun() {
        const r = dryRun;
        m.setContent(h('div', { class: 'svc-snap' },
          h('div', { class: 'banner info', 'data-testid': 'svc-snap-dry' }, icon('info'), h('span', { class: 'grow' }, t('svc.snap.dry', { service: nameOf(service) }))),
          r.beforeGoLive ? h('div', { class: 'banner warn', 'data-testid': 'svc-snap-golive' }, icon('alert'), h('span', { class: 'grow' }, t('svc.snap.beforeGoLive'))) : null,
          r.incomplete ? h('div', { class: 'banner warn', 'data-testid': 'svc-snap-incomplete' }, icon('alert'), h('span', { class: 'grow' }, t('svc.snap.incomplete'))) : null,
          reportBox(r, 'svc-snap-report')));
        m.setFooter([
          h('button', {
            type: 'button', class: 'btn', 'data-testid': 'svc-snap-discard',
            onclick: busyClick(async () => {
              await discard();
              m.setContent(h('div', { class: 'banner info', 'data-testid': 'svc-snap-discarded' }, icon('info'), h('span', { class: 'grow' }, t('svc.snap.discarded', { service: nameOf(service) }))));
              m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-close', onclick: () => { end('cancelled'); close(); } }, t('g.close'))]);
            }),
          }, t('svc.snap.discard')),
          h('button', {
            type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-apply',
            onclick: busyClick(async () => {
              const path = followPath(action, 'apply', r.id);
              // Nothing closes the dialog nor discards it while it is applied.
              const pending = dryRun;
              dryRun = null;
              m.setDismissible(false);
              const discardBtn = m.el.querySelector('[data-testid="svc-snap-discard"]');
              if (discardBtn) discardBtn.disabled = true;
              const answer = path ? await sending(() => viaTab(service, { method: 'POST', path, max: LIMITS.body, post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders } }, { tabId: got.tabId }))
                : { problem: { key: 'svc.err.refusedLocal' } };
              m.setDismissible(true);
              if (discardBtn) discardBtn.disabled = false;
              if (answer.problem) {
                m.setContent(h('div', null, problemBox(service, answer.problem, answer), reportBox(r, 'svc-snap-report')));
                // Maybe applied: neither applied again nor discarded from here.
                if (answer.problem.key === 'svc.err.unknown') {
                  m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-close', onclick: () => close() }, t('g.close'))]);
                  end('failed');
                  return;
                }
                dryRun = pending;
                return;
              }
              const applied = snapshotReportOf(answer.json) || r;
              const summary = t('svc.snap.summary', { pos: applied.counts.posCreated + applied.counts.posUpdated, receipts: applied.counts.receiptsAdded + applied.counts.receiptsUpdated });
              m.setContent(h('div', { class: 'svc-snap' },
                h('div', { class: 'banner ok', 'data-testid': 'svc-snap-applied' }, icon('checkCircle'), h('span', { class: 'grow' }, t('svc.snap.applied', { service: nameOf(service) }))),
                reportBox(applied, 'svc-snap-result')));
              m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-close', onclick: () => { end('done', summary); close(); } }, t('g.close'))]);
              end('done', summary);
            }),
          }, icon('check', { size: 16 }), t('svc.snap.apply', { service: nameOf(service) })),
        ]);
      }
    },
  });
}

// Talentia's lists read (PO Boost just opened by an offer: signed in, then its lists read), within `ms`: true, or false
// (signed out, or not read in time).
function listsRead(ctx, ms = 90e3) {
  const ready = () => ctx.service.state.status === 'connected' && !!ctx.service.ordersAt && ctx.service.receptionLoading !== true;
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const st = ctx.service.state.status;
      if (ready() || Date.now() - start > ms || (Date.now() - start > 5000 && ['signed_out', 'expired', 'error', 'no_access'].includes(st))) {
        clearInterval(timer);
        resolve(ready());
      }
    }, 300);
  });
}

// ---------------------------------------------------------------- new settings from the service

async function refreshSettings(ctx, service, req) {
  const got = await ensureManifest(ctx, service, { tabId: req.tabId });
  if (!got.manifest) {
    if (got.problem && failDialog(service, got.problem, got.answer, { again: () => runRequest(ctx, req), req })) return undefined;
    return reportResult(req, got.problem ? 'failed' : 'cancelled', '');
  }
  const action = actionOf(got.manifest, 'refreshSettings', allowedOf(service));
  if (!action) {
    toast(t('svc.notOffered', { service: nameOf(service) }), 'bad', 8000);
    return reportResult(req, 'failed', '');
  }
  const read = await readSettingsVia(service, action.path, { tabId: got.tabId });
  if (read.problem) {
    if (failDialog(service, read.problem, read.answer, { again: () => runRequest(ctx, req), req })) return undefined;
    return reportResult(req, 'failed', '');
  }
  const org = ctx.config.org;
  const layers = layersOf(org, (await globalThis.chrome.storage.local.get(LAYERS_KEY).catch(() => ({})))?.[LAYERS_KEY]);
  const result = addLayer(layers, { source: newSource('service', { label: nameOf(service), url: action.path, service: service.id, role: 'added' }), raw: read.raw }, { insecure: INSECURE });
  if (result.problems) {
    toast(result.problems.map(orgProblemText).join(' '), 'bad', 12000);
    return reportResult(req, 'failed', '');
  }
  if (sameSettings(result.settings, org)) {
    toast(t('org.upToDate'), 'info', 6000);
    return reportResult(req, 'done', t('svc.settingsSame'));
  }
  const { openSetup } = await import('../views/setup.js');
  openSetup({
    current: org, candidate: result.settings, candidateLayers: result.layers,
    onSaved: () => reportResult(req, 'done', t('svc.settingsApplied')), onKept: () => reportResult(req, 'cancelled', ''),
  });
  return undefined;
}

// Settings read through the service's tab (refreshSettings, and Refresh now of settings it gave): { raw } or
// { problem, answer }.
export async function readSettingsVia(service, path, { tabId = null } = {}) {
  const answer = await viaTab(service, { method: 'GET', path, max: 512 * 1024 }, { tabId });
  if (answer.problem) return { problem: answer.problem, answer };
  const read = parseOrgAddition(answer.text || '');
  if (read.problems) return { problem: { key: read.problems[0].key }, answer };
  return { raw: read.raw };
}

// ---------------------------------------------------------------- Settings & help → Services: each one's connection

// The connection of a service that works through its site: Not allowed yet (Allow PO Boost on {host}), Allowed (Open
// {service} and sign in), or Connected (signed in there as {user.name}, its options' revision); Check connection, Review
// new options, Disconnect; the results waiting to send.
export function serviceConnection(ctx, service) {
  const box = h('div', { class: 'svc-conn', 'data-testid': 'svc-conn', 'data-id': service.id, 'aria-live': 'polite' });
  if (!wantsPage(service) || ctx.config?.org?.demo) return null;
  const name = nameOf(service);
  const host = serviceHost(service);
  const state = (key, tone, ...rest) => h('div', { class: `svc-conn-state ${tone}-text`, 'data-testid': 'svc-conn-state', 'data-state': key }, icon(tone === 'ok' ? 'checkCircle' : tone === 'bad' ? 'alert' : 'info', { size: 14 }), h('span', null, ...rest));
  const draw = async () => {
    const allowed = await siteAllowed(service);
    if (!allowed) {
      box.replaceChildren(state('notAllowed', 'muted', t('svc.c.notAllowed')),
        h('p', { class: 'help' }, t('svc.c.text', { service: name, host })),
        h('div', { class: 'bk-actions' }, h('button', {
          type: 'button', class: 'btn primary', 'data-testid': 'svc-allow',
          // Asked at once, in the click's own task.
          onclick: () => { allowSite(service).then((ok) => { if (!ok) toast(t('svc.c.declined', { host }), 'info', 7000); draw(); }).catch((err) => toast(errorText(err), 'bad', 7000)); },
        }, icon('check', { size: 16 }), t('svc.allowOn', { host }))));
      return;
    }
    const tabs = await serviceTabs(service);
    const kept = await confirmedManifest(service);
    const waiting = waitingOf(outboxOf(await store.get(store.KEYS.serviceOutbox, []).catch(() => [])), service.id).filter((e) => e.status === 'waiting');
    let signed = null;
    let problem = null;
    if (tabs.length) {
      const read = await readManifest(service);
      if (read.problem) problem = read;
      else signed = read;
    }
    const actions = [];
    if (!tabs.length || problem?.problem?.key === 'svc.err.noTab') {
      box.replaceChildren(state('open', 'muted', t('svc.c.allowed'), ' · ', t('svc.c.openSignIn', { service: name })));
      actions.push(h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-open-site', onclick: () => openService(service) }, icon('external', { size: 16 }), t('svc.openSite', { service: name })));
    } else if (problem) {
      box.replaceChildren(state('problem', 'bad', problemText(service, problem.problem, problem.answer)));
      // Its tab not reached even with PO Boost's page script started again there (1.77.1): reloading it helps.
      if (problem.problem?.key === 'svc.err.unreachable') {
        actions.push(h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-reload-tab', onclick: busyClick(async () => { await reloadService(service); }) }, icon('refresh', { size: 16 }), t('svc.reach.reload')));
      }
    } else {
      const mf = signed.manifest;
      box.replaceChildren(state('connected', 'ok', mf.user?.name ? t('svc.c.signedInAs', { name: mf.user.name }) : t('svc.c.signedIn')),
        h('div', { class: 'help', 'data-testid': 'svc-conn-options' }, kept ? t('svc.c.options', { service: name, rev: kept.manifest.revision }) : t('svc.c.optionsNone', { service: name }),
          signed.first || signed.changes.length ? [' ', h('b', { class: 'warn-text', 'data-testid': 'svc-conn-new' }, t('svc.c.newOptions'))] : null));
      if (signed.first || signed.changes.length) {
        actions.push(h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-review-options', onclick: busyClick(async () => { await ensureManifest(ctx, service); draw(); }) }, t('svc.c.review')));
      }
    }
    if (waiting.length) {
      box.append(h('div', { class: 'svc-conn-waiting', 'data-testid': 'svc-conn-waiting' }, icon('clock', { size: 14 }), h('span', null, tn('svc.ob.banner', waiting.length, { service: name }))));
      actions.push(h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-conn-send', onclick: () => outboxDialog(ctx, service) }, icon('send', { size: 16 }), t('svc.ob.open')));
    }
    actions.push(
      h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-check', onclick: busyClick(() => draw()) }, icon('refresh', { size: 16 }), t('svc.c.check')),
      h('button', {
        type: 'button', class: 'btn ghost', 'data-testid': 'svc-disconnect',
        onclick: busyClick(async () => {
          if (!(await confirmDialog({ title: t('svc.c.disconnectTitle', { service: name }), text: t('svc.c.disconnectText', { service: name, host }), confirmLabel: t('svc.c.disconnect') }))) return;
          await disconnectSite(service);
          draw();
        }),
      }, t('svc.c.disconnect')));
    box.append(h('div', { class: 'bk-actions' }, ...actions));
  };
  box.append(state('checking', 'muted', t('svc.c.checking')));
  draw().catch(() => box.replaceChildren(state('problem', 'bad', t('svc.err.other', { service: name, status: '' }))));
  return box;
}
