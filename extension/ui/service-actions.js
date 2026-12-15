// Working with a service through its tab, in PO Boost's page (1.75, docs/companion.md): the requests the background hands
// over (a page's offer, a popup's action), the service's manifest reviewed before it is used, its receipt plan read live
// and opened in the review (ui/receipt-review.js), the results sent back (an outbox: days only), a snapshot checked then
// applied or discarded, new settings reviewed before and after. Every request goes through the service's own signed-in
// tab (lib/service-client.js); nothing is applied or sent before the user confirms here.
import { h, icon } from './dom.js';
import { openModal, toast, busyClick, confirmDialog } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { todayIso, displayNumber } from '../lib/format.js';
import { allows, serviceName, serviceHost } from '../lib/services.js';
import {
  LIMITS, actionOf, actionPath, followPath, snapshotReportOf, answerTitle, actionsAllowed, scopeKey, sameScope,
} from '../lib/service-protocol.js';
import {
  REQUEST_KEY, serviceById, connectedServices, requestOf, outboxOf, withEntries, waitingOf, outboxCounts, acksOf,
} from '../lib/service-state.js';
import { viaTab, readManifest, confirmManifest, confirmedManifest, serviceTabs, siteAllowed, allowSite, disconnectSite } from '../lib/service-client.js';
import { wantsPage } from '../lib/service-state.js';
import { parsePlan } from '../lib/companion-plan.js';
import { parseOrgAddition, addLayer, sameSettings, newSource, layersOf } from '../lib/org-merge.js';
import { exportDialog, monthName } from './companion.js';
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

// The result of an offer, back to its page (counts only); nothing for a popup's request.
export function reportResult(req, status, summary = '') {
  if (!req?.offer) return;
  globalThis.chrome?.runtime?.sendMessage({ kind: 'svc-result', requestId: req.id, status, summary: String(summary).slice(0, 200) }).catch(() => {});
}

// ---------------------------------------------------------------- requests handed over by the background

// The request kept for this tab (an offer, a popup's action) taken once, then done. Not in the demo.
export async function watchServiceRequests(ctx) {
  const session = globalThis.chrome?.storage?.session;
  if (ctx.config?.org?.demo || !session) return;
  const me = (await globalThis.chrome.tabs.getCurrent().catch(() => null))?.id;
  const take = async () => {
    const raw = (await session.get(REQUEST_KEY).catch(() => ({})))?.[REQUEST_KEY];
    const req = requestOf(raw);
    if (!req || req.appTabId !== me || Date.now() - req.at > 120e3) return;
    await session.remove(REQUEST_KEY).catch(() => {});
    runRequest(ctx, req).catch(() => reportResult(req, 'failed', ''));
  };
  session.onChanged.addListener((changes) => { if (changes[REQUEST_KEY]?.newValue) take(); });
  take();
}

export async function runRequest(ctx, req) {
  const service = serviceById(ctx.config?.org, req.service);
  if (!service) return reportResult(req, 'failed', '');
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

// The organization settings read again from their links and services' pages, without asking anything (1.76): at most
// every 30 minutes per tab, when a service's request opens PO Boost; only a change is said (a message: Review, once no
// dialog is open), shown then in the same before/after review as Check for updates.
let quietAt = 0;
export async function quietSettingsCheck(ctx, { now = Date.now() } = {}) {
  const org = ctx.config?.org;
  if (!org || org.demo || now - quietAt < 30 * 60e3) return null;
  quietAt = now;
  const { checkForUpdates, openSetup } = await import('../views/setup.js');
  const { readableSources } = await import('../lib/org-merge.js');
  if (!readableSources(org).length) return null;
  const read = await checkForUpdates(org, { silent: true });
  if (read.problems || !read.settings || sameSettings(read.settings, org)) return null;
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
    action: { label: t('svc.settingsReview'), testId: 'svc-settings-review', run: () => openSetup({ current: org, candidate: read.settings, candidateLayers: read.layers, failures: [] }) },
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

async function livePlan(ctx, service, req) {
  const got = await ensureManifest(ctx, service, { tabId: req.tabId });
  if (!got.manifest) {
    if (got.problem) failDialog(service, got.problem, got.answer);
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
  const path = actionPath(action, { month, scope });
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
    failDialog(service, answer.problem, answer);
    return reportResult(req, 'failed', '');
  }
  if (answer.status !== 304) {
    const at = new Date().toTimeString().slice(0, 5);
    const read = parsePlan(answer.text || '', { today: todayIso(), settings: ctx.settings, name: t('svc.planSource', { time: at }) });
    if (read.problems) {
      toast(`${t('cpl.err.title')} ${read.problems.slice(0, 3).map((x) => t(x.key, { ...(x.params || {}), month: x.params?.month ? monthName(x.params.month) : '' })).join(' ')}`, 'bad', 12000);
      return reportResult(req, 'failed', '');
    }
    // The plan of this service (1.75.1): its review, names and results are this service's, never another's. Its scope
    // and the person's name the page gave (1.76), for the review's title.
    read.plan.service = service.id;
    read.plan.scope = scope;
    if (scope.personId && req.label) read.plan.scopeLabel = req.label;
    ctx.planEtags = {};
    ctx.companionPlan = read.plan;
    if (answer.etag) ctx.planEtags[service.id] = { month, scope: scopeKey(scope), etag: answer.etag, plan: planKey(read.plan) };
    await store.set(store.KEYS.companionPlan, read.plan);
    ctx.planEvents?.dispatchEvent(new Event('change'));
  }
  // Purchase orders → Active opens the review once its lists are read (views/orders.js).
  ctx.pendingReview = { service, scope, tabId: answer.tabId, request: req, manifest: got.manifest };
  ctx.navigate('orders', { stage: 'active' });
  ctx.planEvents?.dispatchEvent(new Event('review'));
  return undefined;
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

function failDialog(service, problem, answer) {
  const m = openModal({ title: nameOf(service), size: 'sm', testId: 'svc-fail' });
  m.setContent(problemBox(service, problem, answer));
  m.setFooter([
    problem?.key === 'svc.err.noTab' || problem?.key === 'svc.err.signIn'
      ? h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-open-site', onclick: () => { globalThis.chrome.tabs.create({ url: `${service.origin}/` }); m.close(); } }, icon('external', { size: 16 }), t('svc.openSite', { service: nameOf(service) })) : null,
    h('button', { type: 'button', class: 'btn primary', 'data-testid': 'svc-fail-close', onclick: () => m.close() }, t('g.close')),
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
      const order = r.group?.order || r.row.order || null;
      const history = order ? await ctx.service.orderHistory(order) : null;
      const same = (history?.receipts || []).filter((x) => x.day === date).map((x) => Number(x.n)).filter(Number.isFinite);
      if (same.length) receiptNos.set(key, Math.max(...same));
    } catch { /* left out: its number is not known */ }
  }
  onReceiptNos?.(receiptNos);
  const talentiaUser = ctx.service.state.requester || ctx.service.state.user?.login || ctx.service.state.user?.userId || '';
  const entries = await acksOf({ results, service: service.id, date, receiptNos, talentiaUser, blocked });
  await store.update(store.KEYS.serviceOutbox, (v) => withEntries(v, entries), []).catch(() => {});
  if (!entries.length) return { sent: 0, kept: 0, entries };
  if (!send) return { sent: 0, kept: entries.length, entries };
  const out = await sendEntries(ctx, service, entries.map((e) => e.key), { tabId });
  return { ...out, entries: out.done?.length ? out.done : entries };
}

// The entries `keys` of the outbox sent to `service` through its tab, one at a time: sent (201, 200 a replay), a problem
// kept with the entry (409, 403, 404, 400: dropped only when the user asks), or a stop (sign in, acting as someone, too
// many requests, no tab: those left waiting). Resolves to { sent, problems, stop }.
export async function sendEntries(ctx, service, keys, { tabId = null } = {}) {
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
    const answer = await viaTab(service, {
      method: 'POST', path: action.path, body: { json: entry.body }, idempotencyKey: entry.key, max: LIMITS.manifest,
      post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders },
    }, { tabId: got.tabId ?? tabId });
    if (!answer.problem) {
      Object.assign(entry, { status: 'sent', sentAt: Date.now(), problem: null });
      sent += 1;
    } else if (['svc.err.conflict', 'svc.err.ownWork', 'svc.err.poUnknown', 'svc.err.schema'].includes(answer.problem.key)) {
      Object.assign(entry, { status: 'problem', problem: answer.problem.key });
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
  return { sent, problems, stop, answer: stopAnswer, done };
}

// What the results sent hold, for the page that offered them: counts only.
export function resultSummary(entries) {
  const c = outboxCounts(entries);
  return [tn('svc.sum.receipts', c.receipts), tn('svc.sum.days', c.days, { qty: displayNumber(c.days, 'en') })].join(' · ');
}

// ---------------------------------------------------------------- the results waiting to send

export function outboxDialog(ctx, service, { tabId = null } = {}) {
  const m = openModal({ title: t('svc.ob.title', { service: nameOf(service) }), size: 'md', testId: 'svc-outbox' });
  const draw = async (note = null) => {
    const list = outboxOf(await store.get(store.KEYS.serviceOutbox, [])).filter((e) => e.service === service.id && e.status !== 'sent');
    const waiting = list.filter((e) => e.status === 'waiting');
    const withProblems = list.filter((e) => e.status === 'problem');
    const c = outboxCounts(waiting);
    m.setContent(h('div', { class: 'svc-outbox' },
      h('p', null, t('svc.ob.text', { service: nameOf(service) })),
      note,
      waiting.length ? h('p', { 'data-testid': 'svc-ob-counts' }, [tn('svc.sum.receipts', c.receipts), tn('rpr.t.lines', c.lines), tn('svc.sum.days', c.days, { qty: displayNumber(c.days, getLanguage()) }),
        c.feedback ? tn('svc.ob.feedback', c.feedback) : null].filter(Boolean).join(' · ')) : h('p', { class: 'muted', 'data-testid': 'svc-ob-none' }, t('svc.ob.none')),
      withProblems.length ? h('ul', { class: 'svc-ob-problems', 'data-testid': 'svc-ob-problems' }, ...withProblems.map((e) => h('li', { 'data-testid': 'svc-ob-problem', 'data-key': e.problem },
        h('span', null, `PO ${e.body.poNumber}${e.body.talentiaReceiptNo ? ` · ${t('svc.ob.receiptNo', { n: e.body.talentiaReceiptNo })}` : ''}: `, t(e.problem, { service: nameOf(service) })), ' ',
        h('button', {
          type: 'button', class: 'btn sm ghost', 'data-testid': 'svc-ob-drop',
          onclick: async () => { await store.update(store.KEYS.serviceOutbox, (v) => outboxOf(v).filter((x) => x.key !== e.key), []); ctx.planEvents?.dispatchEvent(new Event('outbox')); draw(); },
        }, t('svc.ob.drop'))))) : null));
    m.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-ob-close', onclick: () => m.close() }, t('g.close')),
      waiting.length ? h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'svc-ob-send',
        onclick: busyClick(async () => {
          const out = await sendEntries(ctx, service, waiting.map((e) => e.key), { tabId });
          const said = out.stop ? problemBox(service, out.stop, out.answer, 'svc-ob-stop')
            : h('div', { class: `banner ${out.problems ? 'warn' : 'ok'}`, 'data-testid': 'svc-ob-done' }, icon(out.problems ? 'alert' : 'checkCircle'),
              h('span', { class: 'grow' }, t('svc.ob.sent', { service: nameOf(service), n: out.sent }), out.problems ? ` ${tn('svc.ob.problems', out.problems)}` : ''));
          draw(said);
        }),
      }, icon('send', { size: 16 }), tn('svc.ob.send', waiting.length)) : null,
    ]);
  };
  draw();
  return m;
}

// The services with results waiting (for a banner): [{ service, entries }].
export async function waitingResults(ctx) {
  const list = outboxOf(await store.get(store.KEYS.serviceOutbox, []).catch(() => []));
  return connectedServices(ctx.config?.org).filter((s) => allows(s, 'sendReceipts')).map((s) => ({ service: s, entries: waitingOf(list, s.id) })).filter((x) => x.entries.length);
}

// ---------------------------------------------------------------- a snapshot, checked then applied

async function sendSnapshot(ctx, service, req) {
  const got = await ensureManifest(ctx, service, { tabId: req.tabId });
  if (!got.manifest) {
    if (got.problem) failDialog(service, got.problem, got.answer);
    return reportResult(req, got.problem ? 'failed' : 'cancelled', '');
  }
  const action = actionOf(got.manifest, 'sendSnapshot', allowedOf(service));
  if (!action) {
    toast(t('svc.notOffered', { service: nameOf(service) }), 'bad', 8000);
    return reportResult(req, 'failed', '');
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
    service, onEnd: (status) => end(status),
    onDoc: (doc, m, text) => {
      let dryRun = null;
      m.setTitle(t('svc.snap.title', { service: nameOf(service) }));
      // Closed: the dry run discarded, nothing applied.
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
        if (dryRun) discard();
        end('cancelled');
        close();
      };
      const counts = [tn('cx.n.pos', doc.pos.length), tn('cx.n.lines', doc.lines.length), tn('cx.n.receipts', doc.receipts.length), doc.invoices ? tn('cx.n.invoices', doc.invoices.length) : null].filter(Boolean).join(' · ');
      m.setContent(h('div', { class: 'svc-snap', 'data-testid': 'svc-snap-what' },
        h('p', null, t('svc.snap.what', { service: nameOf(service) })),
        h('p', { 'data-testid': 'svc-snap-counts' }, h('b', null, counts)),
        h('p', { class: 'help' }, t('svc.snap.fields'))));
      const sendBtn = h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'svc-snap-send',
        onclick: busyClick(async () => {
          const answer = await viaTab(service, {
            method: 'POST', path: action.path, max: LIMITS.body, body: { file: { name: 'companion-snapshot.json', text } },
            post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders },
          }, { tabId: got.tabId });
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
              const answer = path ? await viaTab(service, { method: 'POST', path, max: LIMITS.body, post: { antiforgery: got.manifest.antiforgery, headers: got.manifest.postHeaders } }, { tabId: got.tabId })
                : { problem: { key: 'svc.err.refusedLocal' } };
              if (answer.problem) {
                m.setContent(h('div', null, problemBox(service, answer.problem, answer), reportBox(r, 'svc-snap-report')));
                return;
              }
              dryRun = null;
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
    if (got.problem) failDialog(service, got.problem, got.answer);
    return reportResult(req, got.problem ? 'failed' : 'cancelled', '');
  }
  const action = actionOf(got.manifest, 'refreshSettings', allowedOf(service));
  if (!action) {
    toast(t('svc.notOffered', { service: nameOf(service) }), 'bad', 8000);
    return reportResult(req, 'failed', '');
  }
  const read = await readSettingsVia(service, action.path, { tabId: got.tabId });
  if (read.problem) {
    failDialog(service, read.problem, read.answer);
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

// Settings read through the service's tab (refreshSettings, and Check for updates of settings it gave): { raw } or
// { problem, answer }.
export async function readSettingsVia(service, path, { tabId = null } = {}) {
  const answer = await viaTab(service, { method: 'GET', path, max: 512 * 1024 }, { tabId });
  if (answer.problem) return { problem: answer.problem, answer };
  const read = parseOrgAddition(answer.text || '');
  if (read.problems) return { problem: { key: read.problems[0].key }, answer };
  return { raw: read.raw };
}

// Whether `service` has a signed-in tab where PO Boost's page script answers (Settings & help, the banner).
export async function tabReady(service) {
  return (await serviceTabs(service)).length > 0;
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
          onclick: () => { allowSite(service).then((ok) => { if (!ok) toast(t('svc.c.declined', { host }), 'info', 7000); draw(); }); },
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
      actions.push(h('button', { type: 'button', class: 'btn', 'data-testid': 'svc-open-site', onclick: () => globalThis.chrome.tabs.create({ url: `${service.origin}/` }) }, icon('external', { size: 16 }), t('svc.openSite', { service: name })));
    } else if (problem) {
      box.replaceChildren(state('problem', 'bad', problemText(service, problem.problem, problem.answer)));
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
