// PO Boost's popup on a tab of a service the organization's settings name and the user allowed (1.75, docs/companion.md):
// set by the background on those tabs only (chrome.action.setPopup); everywhere else the icon opens PO Boost. Since 1.76
// it is one thing at a time: one status line ("Connected as Jane · receive by 2026-12-16"), one main button from what the
// page shows (a person, a PO, a list: its validated days, read now with the user's session there), or a calm note when
// there is nothing to receive, and none for a page where the user receives nothing; the results not sent yet; under More,
// "Update the tracker from Talentia". It writes nothing: each action opens PO Boost, where the user checks and confirms.
import { ORG, APP_CONFIG } from './org.js';
import { h, icon } from './ui/dom.js';
import { t, tn, setLanguage, getLanguage } from './lib/i18n.js';
import * as store from './lib/store.js';
import { readLock, personId } from './lib/data-owner.js';
import { keepCopy, keptCopy } from './lib/session-copy.js';
import { todayIso, displayNumber } from './lib/format.js';
import { allows, serviceName } from './lib/services.js';
import { actionOf, actionPath, scopeOfContext, scopeKey, contextForPage, LIMITS } from './lib/service-protocol.js';
import { serviceAt, serviceById, outboxOf, waitingOf, TABS_KEY } from './lib/service-state.js';
import { siteAllowed, allowSite, readManifest, confirmManifest, confirmedManifest, viaTab, startInOpenTabs } from './lib/service-client.js';
import { parsePlan } from './lib/companion-plan.js';
import { firstNameOf, planCounts, mainAction, anywayRoute, closesSoon } from './lib/service-popup.js';

const root = document.getElementById('popup');
const params = new URLSearchParams(location.search);
// The scoped plans' counts the popup last read, with their ETags (per service, month and scope), for this browser session.
const CACHE_KEY = 'svcPopupPlans';

const lang = () => getLanguage();
const qty = (n) => displayNumber(n, lang());
const monthOnly = (ym) => new Intl.DateTimeFormat(lang() === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long' }).format(new Date(`${ym}-01T00:00:00`));
const send = (msg) => globalThis.chrome.runtime.sendMessage({ ...msg, mark: store.askerMark() }).catch(() => null);
// What a button asks of PO Boost for the owner: not once another person is signed in (1.100).
const ask = (msg) => async () => {
  try {
    await (await store.whileOurs(() => ({ sent: send(msg) }))).sent;
  } catch {
    showLocked();
    return;
  }
  window.close();
};
const request = (service, tabId, action, extra = {}) => ask({ kind: 'svc-request', request: { action, service: service.id, tabId, ...extra } });
// A button that waits for its action (keyboard and screen readers: a plain button, its text its name).
function button(attrs, ...children) {
  return h('button', {
    type: 'button', ...attrs,
    onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await attrs.onclick(); } finally { b.disabled = false; }
    },
  }, ...children);
}

// Another person is signed in to Talentia (lib/data-owner.js), as the popup opens or while it is open: nothing of what is
// kept here, from then on.
let locked = false;
let owner = '';
function showLocked() {
  locked = true;
  frame(null, { status: statusLine('locked', t('lk.popup'), 'w') });
}
// Everything else the popup shows, checked right before (1.100).
const paint = (service, view) => store.whileOurs(() => {
  if (locked) throw new store.StaleDataError();
  frame(service, view);
});

function frame(service, { status = null, main = [], footer = true }) {
  const talentia = APP_CONFIG?.baseUrl && !ORG?.demo;
  root.replaceChildren(
    h('header', { class: 'sp-h' }, h('img', { src: 'icons/icon32.png', alt: '', width: 22, height: 22 }),
      h('b', { 'data-testid': 'pp-name' }, service ? serviceName(service, lang()) : 'PO Boost')),
    status,
    ...main,
    footer ? h('footer', { class: 'sp-f' },
      talentia ? button({ class: 'sp-ic', 'data-testid': 'pp-talentia', title: t('pop.talentia'), 'aria-label': t('pop.talentia'), onclick: async () => { await globalThis.chrome.tabs.create({ url: `${APP_CONFIG.baseUrl}/talentiafinance/` }); window.close(); } }, icon('external', { size: 15 })) : null,
      button({ class: 'sp-ic', 'data-testid': 'pp-app', title: t('pop.app'), 'aria-label': t('pop.app'), onclick: async () => { await send({ kind: 'svc-open' }); window.close(); } }, icon('home', { size: 15 }))) : null);
}
// One line, never wrapping: its first part shortened if it must be, its date (`tail`) never.
const statusLine = (key, text, tone = 'muted', tail = '') => h('div', { class: `sp-st ${tone}`, role: 'status', 'data-testid': 'pp-state', 'data-state': key, title: `${text}${tail}` },
  tone === 'ok' ? h('span', { class: 'sp-dot', 'aria-hidden': 'true' }) : null,
  h('span', { class: 'sp-st-t' }, tail ? h('span', { class: 'sp-st-n' }, text) : text, tail || null));
const calm = (title, sub = '') => h('div', { class: 'sp-calm', 'data-testid': 'pp-calm' }, h('div', null, title), sub ? h('small', null, sub) : null);

async function tabOf() {
  const id = Number(params.get('tab'));
  if (Number.isInteger(id) && id > 0) return globalThis.chrome.tabs.get(id).catch(() => null);
  const [tab] = await globalThis.chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  return tab || null;
}
// The page's context, as its latest hello said it (the background checked and kept it for that tab), while the tab still
// shows that page (1.76.1: its address now, and the document that said it when the browser tells); a list otherwise.
async function contextOfTab(tab, service) {
  const rec = (await globalThis.chrome.storage.session.get(TABS_KEY).catch(() => ({})))?.[TABS_KEY]?.[tab?.id];
  const context = contextForPage(rec, tab?.url, service);
  if (context.kind === 'list' || !rec.documentId) return context;
  // Another document since (a reload without a hello): gone, so the message cannot reach it.
  const alive = await globalThis.chrome.tabs.sendMessage(tab.id, { kind: 'svc-ping' }, { frameId: 0, documentId: rec.documentId }).then(() => true, () => false);
  return alive ? context : { kind: 'list' };
}

// The scoped plan's counts, read now through the tab (its ETag kept for this session: usually nothing new to read).
// { counts } or { notFound } or { problem }.
async function scopedCounts(service, action, tabId, month, scope) {
  const path = actionPath(action, { month, scope });
  if (!path) return { problem: { key: 'svc.notOffered' } };
  const key = `${service.id}|${month}|${scopeKey(scope)}`;
  const cache = (await keptCopy(CACHE_KEY, owner).catch(() => null)) || {};
  const kept = cache[key];
  let answer = await viaTab(service, { method: 'GET', path, max: LIMITS.plan, etag: kept?.etag || null }, { tabId });
  if (!answer.problem && answer.status === 304 && kept?.etag && kept.counts) return { counts: kept.counts };
  // A 304 to no ETag of PO Boost's: read again in full, once.
  if (!answer.problem && answer.status === 304) answer = await viaTab(service, { method: 'GET', path, max: LIMITS.plan }, { tabId });
  if (answer.problem?.key === 'svc.err.nothingHere') return { notFound: true };
  if (answer.problem) return { problem: answer.problem, answer };
  if (answer.status !== 200) return { problem: { key: 'svc.err.planMissing' } };
  const settings = await store.get(store.KEYS.settings, {}).catch(() => ({}));
  const read = parsePlan(answer.text || '', { today: todayIso(), settings });
  if (!read.plan) return { problem: { key: 'svc.err.planUnreadable' } };
  const counts = planCounts(read.plan);
  if (answer.etag) {
    const next = { ...cache, [key]: { etag: answer.etag, counts, at: Date.now() } };
    const keys = Object.keys(next).sort((a, b) => next[b].at - next[a].at).slice(0, 30);
    await keepCopy(CACHE_KEY, Object.fromEntries(keys.map((k) => [k, next[k]])), owner).catch(() => {});
  }
  return { counts };
}

async function render() {
  const settings = await store.get(store.KEYS.settings, {}).catch(() => ({}));
  const lock = ORG?.demo ? null : await readLock().catch(() => null);
  setLanguage(lock?.lang || settings?.lang || (navigator.language?.startsWith('fr') ? 'fr' : 'en'));
  document.documentElement.lang = getLanguage();
  if (lock || locked) {
    showLocked();
    return;
  }
  owner = personId((await store.get(store.KEYS.dataOwner, null).catch(() => null))?.userId);
  const tab = await tabOf();
  let origin = '';
  try { origin = tab?.url ? new URL(tab.url).origin : ''; } catch { origin = ''; }
  const service = (params.get('service') ? serviceById(ORG, params.get('service')) : null) || serviceAt(ORG, origin);
  const tabId = tab?.id ?? null;
  if (!service) {
    await paint(null, { status: statusLine('none', t('pop.none')) });
    return;
  }
  const name = serviceName(service, lang());
  if (!(await siteAllowed(service))) {
    await paint(service, {
      status: statusLine('notAllowed', t('pop.notAllowed'), 'w'),
      main: [button({ class: 'sp-main', 'data-testid': 'pp-allow', onclick: async () => { await allowSite(service).catch(() => {}); await start(); } }, h('span', null, t('pop.allow')))],
    });
    return;
  }
  await paint(service, { status: statusLine('checking', t('svc.c.checking')) });
  let read = await readManifest(service, { tabId });
  // A tab opened before PO Boost was allowed there: its page script started now, then asked again.
  if (read.problem?.key === 'svc.err.noTab' && tabId != null) {
    await startInOpenTabs(service);
    read = await readManifest(service, { tabId });
  }
  const waiting = waitingOf(outboxOf(await store.get(store.KEYS.serviceOutbox, []).catch(() => [])), service.id).filter((e) => e.status === 'waiting');
  const outbox = waiting.length ? h('div', { class: 'sp-note', 'data-testid': 'pp-outbox' }, h('span', null, tn('pop.notSent', waiting.length)),
    button({ class: 'sp-link', 'data-testid': 'pp-send', onclick: request(service, tabId, 'sendResults') }, t('pop.send'))) : null;
  if (read.problem) {
    const signIn = read.problem.key === 'svc.err.signIn' || read.problem.key === 'svc.err.noTab';
    await paint(service, { status: statusLine(signIn ? 'signedOut' : 'problem', signIn ? t('pop.signedOut') : t(read.problem.key, { service: name, status: read.answer?.status ?? '' }), 'w'), main: [outbox].filter(Boolean) });
    return;
  }
  const mf = read.manifest;
  const first = firstNameOf(mf.user);
  const status = statusLine('signedIn', first ? t('pop.connectedAs', { name: first }) : t('pop.connected'), 'ok', (mf.nextClosesOn || mf.closesOn) ? ` · ${t('pop.receiveBy', { date: mf.nextClosesOn || mf.closesOn })}` : '');
  // The next deadline today or tomorrow (1.82, `nextClosesOn`): one red chip under the status line.
  const soon = closesSoon(mf, todayIso());
  const soonChip = soon ? h('div', { class: 'sp-soon', 'data-testid': 'pp-soon', 'data-when': soon, role: 'note' },
    icon('clock', { size: 13 }), h('span', null, t(`pop.soon.${soon}`, { date: mf.nextClosesOn || mf.closesOn }))) : null;
  // The tracker's options: new ones are reviewed in PO Boost first (the one main button then); the same ones, kept quietly.
  if (read.first || read.changes.length) {
    await paint(service, { status, main: [soonChip, button({ class: 'sp-main', 'data-testid': 'pp-review-options', onclick: request(service, tabId, 'checkManifest') }, h('span', null, t('pop.newOptions')), h('small', null, t('pop.newOptionsDetail'))), outbox].filter(Boolean) });
    return;
  }
  if (!read.notModified) await confirmManifest(service, { raw: read.raw, etag: read.etag }).catch(() => {});
  const allowed = (f) => allows(service, f);
  const plan = actionOf(mf, 'reviewPlan', allowed);
  const snapshot = actionOf(mf, 'sendSnapshot', allowed);
  const month = mf.openMonth || todayIso().slice(0, 7);
  const context = await contextOfTab(tab, service);
  const scope = scopeOfContext(context);
  let main = null;
  let nothing = false;
  if (plan && scope) {
    const got = await scopedCounts(service, plan, tabId, month, scope);
    const act = got.problem ? null : mainAction(context, got.counts, { notFound: got.notFound });
    if (got.problem) main = calm(t(got.problem.key, { service: name, status: got.answer?.status ?? '' }));
    else if (act.kind === 'nothing') {
      nothing = true;
      main = act.here ? calm(t('pop.nothingHere')) : calm(t('pop.nothingYet'), act.waiting ? tn('pop.waitingValidation', act.waiting)
        : act.attention ? tn('pop.toCheck', act.attention) : t('pop.nothingFor', { month: monthOnly(month) }));
      // Nobody stuck (1.77): on a person's or a PO's page, receiving in Talentia stays one click away; nothing is sent to
      // the service.
      const route = anywayRoute(context);
      if (route) {
        main = h('div', null, main, button({
          class: 'sp-anyway', 'data-testid': 'pp-anyway', title: t('pop.anywayTip'),
          onclick: ask({ kind: 'svc-open', route }),
        }, t('pop.anyway')));
      }
    } else if (act.kind !== 'none') {
      const days = act.days ? tn('pop.days', act.days, { qty: qty(act.days) }) : tn('pop.lines', act.lines);
      const [title, sub] = act.kind === 'person'
        ? [t('pop.receiveFor', { days, name: act.name }), [act.pos.length === 1 ? t('pop.po', { po: act.pos[0] }) : tn('pop.pos', act.pos.length), monthOnly(month), t('pop.youCheck')].join(' · ')]
        : act.kind === 'po'
          ? [t(act.line ? 'pop.receiveOnLine' : 'pop.receiveOn', { days: act.days ? tn('pop.dayCount', act.days, { qty: qty(act.days) }) : days, po: act.po, line: act.line }), [act.received != null && act.validated != null ? t('pop.receivedOf', { received: qty(act.received), validated: qty(act.validated) }) : null, t('pop.youCheckFirst')].filter(Boolean).join(' · ')]
          : [t('pop.receiveList', { days, n: act.pos.length }), [monthOnly(month), t('pop.youCheck')].join(' · ')];
      main = button({
        class: 'sp-main', 'data-testid': 'pp-main', 'data-kind': act.kind,
        onclick: request(service, tabId, 'reviewPlan', { month, scope, ...(context.kind === 'person' ? { label: context.personName } : {}) }),
      }, h('span', { 'data-testid': 'pp-main-title' }, title), h('small', { 'data-testid': 'pp-main-sub' }, sub));
    }
  }
  const more = snapshot ? h('details', { class: 'sp-more', 'data-testid': 'pp-more' }, h('summary', null, t('pop.more')),
    button({ class: 'sp-more-it', 'data-testid': 'pp-update', onclick: request(service, tabId, 'sendSnapshot') }, t('pop.update'))) : null;
  // Nothing left to receive here: no deadline to hurry for.
  await paint(service, { status, main: [nothing ? null : soonChip, main, outbox, more].filter(Boolean) });
}

const start = () => render().catch((err) => {
  if (locked || err instanceof store.StaleDataError) showLocked();
  else frame(null, { status: statusLine('problem', t('svc.err.other', { service: '', status: '' }), 'w') });
});
store.onChange((changes) => {
  if (!ORG?.demo && store.isLock(changes)) showLocked();
});
store.adoptGeneration().then(start, start);
