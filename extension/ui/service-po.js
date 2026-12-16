// A PO's figures from a service (1.82, docs/companion.md, "From {service}"): on PO Boost's PO page, only for a service whose
// confirmed manifest declares a `poInfo` action (and whose settings allow its receipt plan, `receivePlan`), read now through
// its signed-in tab: days only, its rows and notes as it gives them (in its user's language, "Others" as it names it),
// never kept. Rows beyond what the PO can still take (`overPo`) are said, never offered to receive. It offers what the
// service's manifest offers: Open in {service} (`openPage` with `{po}`/`{company}`), Receive these days (its receipt plan
// for this PO, reviewed in PO Boost), and Refresh from Talentia (a snapshot of this PO only, `scopedSnapshot`) when the
// service says its figures may be outdated. Nothing is sent from here: each opens PO Boost's own review.
import { h, icon } from './dom.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayNumber } from '../lib/format.js';
import { allows, serviceName } from '../lib/services.js';
import { connectedServices } from '../lib/service-state.js';
import { actionOf, actionPath, poInfoOf, openPageUrl, poPageOf, takesScopedSnapshot, LIMITS, PO_ROW_STATUSES } from '../lib/service-protocol.js';
import { siteAllowed, confirmedManifest, viaTab, reachProblem, openService, onServiceReady } from '../lib/service-client.js';
import { openExternal } from './open.js';
import { problemText } from './service-actions.js';

const TONES = { closedInTalentia: 'muted', autoReceipt: 'info', toReceive: 'warn', overPo: 'bad', submitted: 'muted', receivedAhead: 'info', received: 'ok', forecast: 'muted' };

// The services that may show a PO's figures (their confirmed manifests declare `poInfo`), with that action.
export async function poInfoServices(ctx) {
  const org = ctx.config?.org;
  const out = [];
  for (const service of connectedServices(org)) {
    if (!allows(service, 'receivePlan')) continue;
    const kept = await confirmedManifest(service).catch(() => null);
    const action = kept ? actionOf(kept.manifest, 'poInfo', (f) => allows(service, f)) : null;
    if (!action || !(await siteAllowed(service).catch(() => false))) continue;
    out.push({ service, manifest: kept.manifest, action });
  }
  return out;
}

// The panel for `order` (a PO Talentia lists): { el } at once (empty until a service declares `poInfo`), filled as read.
// `onReceive(service)`: its receipt plan for this PO; `onRefresh(service)`: its scoped snapshot; `onOpen()` leaves the page.
export function servicePoPanel(ctx, order, { onReceive = null, onRefresh = null } = {}) {
  const el = h('div', { class: 'svc-po-wrap', 'data-testid': 'svc-po-wrap' });
  const po = String(order?.number ?? '');
  const company = String(order?.company || ctx.service?.company || '');
  if (!/^\d{1,12}$/.test(po) || !/^[A-Za-z0-9_-]{1,20}$/.test(company)) return { el };
  const stops = [];
  const boxes = [];
  const listed = poInfoServices(ctx).then((list) => {
    for (const one of list) {
      const box = h('section', { class: 'svc-po', 'data-testid': 'svc-po', 'data-service': one.service.id, role: 'region', 'aria-label': t('spo.title', { service: serviceName(one.service, getLanguage()) }) });
      el.append(box);
      boxes.push([one, box]);
      load(one, box);
    }
  }).catch(() => {});
  // Each read anew (1.83, the page's Refresh): never kept, never asked If-None-Match; the last one asked is the one shown.
  const reads = new WeakMap();

  async function load(one, box) {
    const { service, manifest, action } = one;
    const mine = (reads.get(box) || 0) + 1;
    reads.set(box, mine);
    const stale = () => !box.isConnected || reads.get(box) !== mine;
    const name = serviceName(service, getLanguage());
    const head = (extra = null) => h('div', { class: 'svc-po-h' }, icon('layers', { size: 15 }), h('b', null, t('spo.title', { service: name })), extra);
    box.replaceChildren(head(), h('div', { class: 'muted svc-po-wait', 'data-testid': 'svc-po-wait' }, t('spo.reading', { service: name })));
    const path = actionPath(action, { scope: { po, company } });
    if (!path) { box.remove(); return; }
    const answer = await viaTab(service, { method: 'GET', path, max: LIMITS.manifest });
    if (stale()) return;
    if (answer.problem) {
      // Not reached (no tab, signed out): said in one line, read again as its tab gets ready.
      if (reachProblem(answer.problem)) {
        box.dataset.state = 'reach';
        box.replaceChildren(head(), h('div', { class: 'svc-po-line', 'data-testid': 'svc-po-reach' },
          h('span', { class: 'muted grow' }, t('spo.reach', { service: name })),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'svc-po-open-site', onclick: () => openService(service) }, icon('external', { size: 14 }), t('svc.openSite', { service: name }))));
        const stop = onServiceReady(service, () => { stop(); if (box.isConnected) load(one, box); });
        stops.push(stop);
        return t('spo.reach', { service: name });
      }
      box.dataset.state = answer.status === 404 ? 'unknown' : 'problem';
      box.replaceChildren(head(), h('div', { class: 'muted', 'data-testid': answer.status === 404 ? 'svc-po-unknown' : 'svc-po-problem' },
        answer.status === 404 ? t('spo.unknown', { service: name, po }) : problemText(service, answer.problem, answer)));
      return answer.status === 404 ? null : problemText(service, answer.problem, answer);
    }
    const read = poInfoOf(answer.json ?? answer.text, { po, company, origin: service.origin });
    if (!read) {
      box.dataset.state = 'problem';
      box.replaceChildren(head(), h('div', { class: 'muted', 'data-testid': 'svc-po-problem' }, t('spo.unreadable', { service: name })));
      return t('spo.unreadable', { service: name });
    }
    draw(one, box, read.info, head);
    return null;
  }

  // Read again now (1.83): resolves once each is read; rejected with what could not be (each box says it too).
  async function reload() {
    await listed;
    const missed = [];
    await Promise.all(boxes.filter(([, box]) => box.isConnected).map(async ([one, box]) => {
      const problem = await load(one, box).catch((err) => err?.message || String(err));
      if (problem) missed.push(t('pd.refresh.poInfo', { service: serviceName(one.service, getLanguage()), error: problem }));
    }));
    if (missed.length) throw new Error(missed.join(' · '));
  }

  function draw({ service, manifest }, box, info, head) {
    const lang = getLanguage();
    const name = serviceName(service, lang);
    const q = (n) => (n == null ? '—' : displayNumber(n, lang));
    const d = (n) => tn('spo.days', n ?? 0, { qty: q(n) });
    box.dataset.state = 'ok';
    box.dataset.stale = String(info.stale);
    const plan = actionOf(manifest, 'reviewPlan', (f) => allows(service, f));
    const snapshot = actionOf(manifest, 'sendSnapshot', (f) => allows(service, f));
    const page = poPageOf(manifest);
    const pageUrl = page ? openPageUrl(page, service.origin, { po, company }) : null;
    const url = pageUrl || info.url;
    const stale = info.stale ? h('span', { class: 'chip warn', 'data-testid': 'svc-po-stale' }, icon('clock', { size: 12 }), t('spo.stale')) : null;
    const synced = info.syncedAt ? h('div', { class: 'muted svc-po-sync', 'data-testid': 'svc-po-synced' },
      t(info.syncedBy ? 'spo.syncedBy' : 'spo.synced', { date: info.syncedAt.slice(0, 10), time: info.syncedAt.slice(11, 16), name: info.syncedBy || '' })) : null;
    const fact = (k, v, tone = '', id = '') => h('div', { class: `pd-fact ${tone}`, 'data-testid': id ? `svc-po-${id}` : null }, h('div', { class: 'k' }, t(k)), h('div', { class: 'v' }, v));
    const facts = h('div', { class: 'svc-po-facts' },
      fact('spo.ordered', d(info.ordered), '', 'ordered'),
      fact('spo.validated', d(info.validated), 'info', 'validated'),
      fact('spo.received', d(info.received), 'ok', 'received'),
      fact('spo.toReceive', d(info.toReceive), info.toReceive > 0 ? 'warn' : '', 'to-receive'));
    const deadline = info.toReceive > 0 && info.closesOn ? h('div', { class: 'svc-po-by', 'data-testid': 'svc-po-by' }, icon('calendar', { size: 13 }), t('spo.by', { date: info.closesOn })) : null;
    const over = info.over > 0 ? h('div', { class: 'banner info svc-po-over', 'data-testid': 'svc-po-over' }, icon('info'),
      h('div', { class: 'grow' }, t('spo.over', { days: d(info.over) }))) : null;
    const statusText = (s) => (PO_ROW_STATUSES.includes(s) ? t(`spo.st.${s}`) : s || '—');
    const rows = info.rows.length ? h('table', { class: 'table svc-po-rows', 'data-testid': 'svc-po-rows' },
      h('thead', null, h('tr', null, ...['spo.c.person', 'spo.c.month', 'spo.c.validated', 'spo.c.received', 'spo.c.toReceive', 'spo.c.status'].map((k, i) => h('th', { class: i > 1 && i < 5 ? 'num' : null }, t(k))))),
      h('tbody', null, ...info.rows.map((r) => h('tr', { 'data-testid': 'svc-po-row', 'data-status': r.status, class: r.status === 'overPo' ? 'over' : null },
        h('td', null, r.name || '—'), h('td', null, r.month), h('td', { class: 'num' }, q(r.validated)), h('td', { class: 'num' }, q(r.received)),
        // Beyond the PO: never to receive here; its days said in its status.
        h('td', { class: 'num' }, r.status === 'overPo' ? '—' : q(r.toReceive)),
        h('td', null, h('span', { class: `chip ${TONES[r.status] || 'muted'}`, 'data-testid': 'svc-po-row-status' }, statusText(r.status),
          r.status === 'overPo' && r.over ? ` · ${d(r.over)}` : '')))))) : null;
    // The service's own lines (its language), except the one giving its address: the button opens it.
    const notes = info.notes.filter((n) => !info.url || !n.includes(info.url));
    const notesEl = notes.length ? h('ul', { class: 'svc-po-notes', 'data-testid': 'svc-po-notes', lang: info.lang }, ...notes.map((n) => h('li', null, n))) : null;
    const actions = h('div', { class: 'svc-po-actions' },
      plan && onReceive && info.toReceive > 0 ? h('button', {
        type: 'button', class: 'btn sm primary', 'data-testid': 'svc-po-receive', onclick: () => onReceive(service),
      }, icon('truck', { size: 14 }), t('spo.receive', { days: d(info.toReceive) })) : null,
      info.stale && snapshot && takesScopedSnapshot(manifest) && onRefresh ? h('button', {
        type: 'button', class: 'btn sm', 'data-testid': 'svc-po-refresh', title: t('spo.refreshTip', { service: name }), onclick: () => onRefresh(service),
      }, icon('refresh', { size: 14 }), t('spo.refresh')) : null,
      url ? h('button', {
        type: 'button', class: 'btn sm ghost', 'data-testid': 'svc-po-open', onclick: () => openExternal(url),
      }, icon('external', { size: 14 }), page ? page.label[lang] || page.label.en : t('svc.openSite', { service: name })) : null);
    box.replaceChildren(head(stale), synced, facts, deadline, over, rows, notesEl, actions);
  }

  return { el, reload, dispose: () => stops.forEach((s) => s()) };
}
