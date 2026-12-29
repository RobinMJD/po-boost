import { h, icon, clear } from '../ui/dom.js';
import { toast } from '../ui/components.js';
import { t, tn, getLanguage, errorText, relativeTime } from '../lib/i18n.js';
import { draftTotal, cloneAsNewDraft, copiedFromOrder, isEmptyDraft, openDrafts, readSource, unlistedOrder, keptEnough } from '../lib/model.js';
import { displayMoney, todayIso } from '../lib/format.js';
import * as store from '../lib/store.js';
import { UNSAFE_TO_RESEND } from '../lib/talentia/service.js';
import { matchSentRecords } from '../lib/lifecycle.js';
import { poBoostTag } from '../ui/lifecycle.js';
import { isOn, hrefOf } from '../lib/features.js';
import { STEPS, matchesQuery } from '../lib/wizard.js';
import { closedEntries, closedKey, orderFromLedger, closedEntryOf, closedStateOf, closedParams } from '../lib/stages.js';
import { orderKey, poKey } from '../lib/po-key.js';
import { shownLists } from '../ui/last-lists.js';
import { startCarried } from '../ui/carry-over.js';

const fromSent = (hi, po, linked = true) => async () => ({
  draft: cloneAsNewDraft(hi.draft, { copiedFrom: { kind: 'history', label: po ? `PO ${po}` : hi.draft.description, ...(po && linked ? { from: { company: String(hi.draft.company || ''), number: String(po) } } : {}) } }),
});
const talentiaLoad = (service, o) => async () => {
  if (!unlistedOrder(o)) toast(t('sf.loadingPo', { po: o.number }), 'info');
  const details = await readSource(service, o);
  return {
    draft: cloneAsNewDraft(details, { copiedFrom: copiedFromOrder(o, details) }),
    after: () => {
      if (details.headerOnly && !details.asRead) toast(t('sf.headerOnly', { po: o.number }), 'info', 7000);
      if (details.truncated) toast(t('np.copiedTruncated', { total: details.lineCount, kept: details.lines.length }), 'bad', 9000);
    },
  };
};
const dayOf = (ts) => (ts ? todayIso(new Date(ts)) : '');

// The closed POs (received in full, closed, locked): Talentia's full list (live, else as last read), then those Talentia
// lists no longer show, as PO Boost kept them. `keys`: the POs already offered.
function closedOrders(ctx, ledger, keys) {
  const shown = shownLists(ctx);
  const out = [];
  for (const c of shown.closed?.orders || []) {
    const key = orderKey(c);
    if (keys.has(key)) continue;
    keys.add(key);
    out.push({ ...c, ledger: closedEntryOf(c) });
  }
  for (const e of closedEntries(ledger, { company: shown.company })) {
    if (keys.has(closedKey(e))) continue;
    keys.add(closedKey(e));
    out.push(orderFromLedger(e));
  }
  return out;
}
const closedStatus = (o, lang) => (unlistedOrder(o) ? t('or.stage.closed') : t(`lc.closed.${closedStateOf(o.ledger)}`, closedParams(o.ledger, (n) => displayMoney(n, lang))));

// What a new PO can start from, as { templatesOn, connected, templates, orders, sent, showSent }: the user's templates
// (when shown), then each PO once, as in Purchase orders: Talentia's, open then closed (one sent with PO Boost from this
// computer has the PO Boost tag and starts from exactly what was sent, every line), then the sends Talentia does not list
// (all of them while Talentia cannot be read). Each source: { kind, key, iconName, title, subtitle, tag, tip, text, load },
// `load` resolving to { draft, after } (`after`: what to say once the draft is shown).
export async function reuseSources(ctx) {
  const service = ctx.service;
  const lang = getLanguage();
  const templatesOn = isOn(ctx.settings, 'templates');
  const [templates, saved, ledger] = await Promise.all([templatesOn ? store.get(store.KEYS.templates, []) : [], store.get(store.KEYS.history, []), store.get(store.KEYS.ledger, null)]);
  const history = (Array.isArray(saved) ? saved : []).filter((hi) => hi?.draft);
  const connected = service.state.status === 'connected';
  const listedOrders = connected ? service.orders || [] : [];
  const { byOrder, unmatched } = matchSentRecords(history, listedOrders);
  const orders = listedOrders.filter((o) => o.mine || byOrder.has(o)).sort((a, b) => Number(b.id) - Number(a.id))
    .map((o) => ({ o, sent: byOrder.get(o) || null, closed: false }));
  // A send whose PO is closed now is offered with it, not twice.
  const byKey = new Map(unmatched.filter((e) => e.poNumber).map((e) => [poKey(e.draft?.company || e.company || service.company, e.poNumber), e]));
  const used = new Set();
  if (connected) {
    for (const o of closedOrders(ctx, ledger, new Set(listedOrders.map(orderKey)))) {
      const sent = byKey.get(orderKey(o)) || null;
      if (sent) used.add(sent);
      // Without a send from this computer, a PO Talentia no longer lists needs its header kept to start from.
      if ((!o.mine && !sent) || (unlistedOrder(o) && !sent && !keptEnough(o))) continue;
      orders.push({ o, sent, closed: true });
    }
  }
  return {
    templatesOn,
    connected,
    ordersLoaded: connected && Array.isArray(service.orders),
    templates: (Array.isArray(templates) ? templates : []).filter((tp) => tp?.draft).map((tp) => ({
      kind: 'template', key: `t:${tp.id}`, iconName: 'layers', title: tp.name,
      subtitle: [tp.draft.supplier?.label, displayMoney(draftTotal(tp.draft), lang)].filter(Boolean).join(' · '),
      text: [tp.name, tp.draft.supplier?.label, tp.draft.supplier?.code, tp.draft.description, tp.draft.department?.label].join(' '),
      // A template is what its user wants in a new PO: used whole, without asking.
      direct: true,
      load: async () => ({ draft: cloneAsNewDraft(tp.draft, { copiedFrom: { kind: 'template', label: tp.name } }) }),
    })),
    orders: orders.map(({ o, sent, closed }) => {
      // From what was sent from this computer; a record that came from a file is not proof: from Talentia, while it lists it.
      const fromRecord = !!sent?.draft && (!sent.importedAt || unlistedOrder(o));
      return {
        kind: 'talentia', key: `o:${o.number}`, iconName: 'file', title: `${t('tl.poNumber', { po: o.number })} · ${o.description}`, tag: sent,
        supplierCode: o.supplierCode || '', company: o.company || '', day: String(o.date || '').slice(0, 10), order: o,
        subtitle: [o.supplierName || o.supplierCode, displayMoney(o.amount, lang), closed ? closedStatus(o, lang) : o.statusLabel].filter(Boolean).join(' · '),
        tip: t(fromRecord ? 'or.useAgainSentTip' : unlistedOrder(o) ? 'or.useAgainKeptTip' : 'or.useAgainTalentiaTip'),
        text: [o.number, o.description, o.supplierName, o.supplierCode].join(' '),
        load: fromRecord ? fromSent(sent, o.number, !unlistedOrder(o)) : talentiaLoad(service, o),
      };
    }),
    showSent: !connected || unmatched.some((e) => !used.has(e)),
    sent: unmatched.filter((e) => !used.has(e)).map((hi) => ({
      kind: 'sent', key: `s:${hi.id || hi.draft.id}`, iconName: 'send', tag: null,
      supplierCode: hi.draft.supplier?.code || '', company: hi.draft.company || '', day: dayOf(hi.sentAt),
      title: hi.poNumber ? `${t('tl.poNumber', { po: hi.poNumber })} · ${hi.draft.description}` : hi.draft.description,
      subtitle: [hi.draft.supplier?.label, displayMoney(hi.amount ?? draftTotal(hi.draft), lang)].filter(Boolean).join(' · '),
      text: [hi.poNumber, hi.draft.description, hi.draft.supplier?.label, hi.draft.supplier?.code].join(' '),
      load: fromSent(hi, hi.poNumber),
    })),
  };
}

// The latest purchase from a supplier, to fill a new PO in like it (1.31): the user's own first (Talentia's POs, open or
// closed, sends from this computer), else the latest of a colleague's in Talentia's lists. A PO only its header was kept
// of comes last: it has no lines. A source as reuseSources() gives (with `by`, the colleague), or null.
export async function lastPurchaseFrom(ctx, { supplierCode, company = '' }) {
  if (!supplierCode) return null;
  const found = await reuseSources(ctx);
  const same = (s) => s.supplierCode === supplierCode && (!company || !s.company || s.company === company);
  const readable = (s) => (unlistedOrder(s.order) && !s.tag ? 0 : 1);
  const own = [...found.orders, ...found.sent].filter(same)
    .sort((a, b) => readable(b) - readable(a) || (b.day || '').localeCompare(a.day || '') || Number(b.order?.id || 0) - Number(a.order?.id || 0));
  if (own.length) return own[0];
  if (!found.connected) return null;
  const lang = getLanguage();
  const open = ctx.service.orders || [];
  const theirs = [...open, ...closedOrders(ctx, null, new Set(open.map(orderKey)))]
    .filter((o) => o.supplierCode === supplierCode && (!company || o.company === company) && !o.mine)
    .sort((a, b) => Number(b.id) - Number(a.id))[0];
  if (!theirs) return null;
  return {
    kind: 'talentia', key: `o:${theirs.number}`, iconName: 'file', title: `${t('tl.poNumber', { po: theirs.number })} · ${theirs.description}`, tag: null,
    subtitle: [theirs.supplierName || theirs.supplierCode, displayMoney(theirs.amount, lang), theirs.ledger ? closedStatus(theirs, lang) : theirs.statusLabel].filter(Boolean).join(' · '),
    supplierCode, company: theirs.company || '', day: String(theirs.date || '').slice(0, 10), order: theirs, by: theirs.createdBy || theirs.requester || '',
    load: talentiaLoad(ctx.service, theirs),
  };
}

// Makes `source` the draft being edited (the one edited before stays in the drafts, unless empty), once the user chose
// what to take from it (ui/carry-over.js). One at a time: a second pick while a PO is read from Talentia would race the
// first. Resolves to whether a draft was started.
let starting = false;
export async function useSource(ctx, source) {
  if (starting) return false;
  starting = true;
  try {
    const { draft, after } = await source.load();
    if (source.direct) await ctx.startNewDraft(draft);
    else if (!(await startCarried(ctx, draft))) return false;
    after?.();
    return true;
  } catch (err) {
    toast(errorText(err), 'bad', 6000);
    return false;
  } finally {
    starting = false;
  }
}

// The new PO's start: from scratch (Enter), the draft being edited or another one, or a purchase made before (a
// template, a PO), found with one search. `onBlank()`: start from scratch; `onContinue()`: go on with the current draft;
// `onStarted()`: a draft was started from a source or a draft. Returns { el, focus, refresh, destroy }.
export function startScreen(ctx, { current, onBlank, onContinue, onStarted }) {
  const lang = getLanguage();
  let sources = null;
  let drafts = [];
  let draftsCount = 0;
  let destroyed = false;
  let seq = 0;

  const search = h('input', {
    class: 'input', type: 'search', id: 'ns-search', autocomplete: 'off', spellcheck: 'false', placeholder: t('ns.searchPh'),
    'aria-label': t('ns.searchLabel'), 'aria-describedby': 'ns-search-keys', 'aria-controls': 'ns-lists', 'data-testid': 'start-search',
  });
  const lists = h('div', { class: 'ns-lists', id: 'ns-lists', 'data-testid': 'start-lists', 'aria-live': 'polite' });
  const draftsBox = h('div', { class: 'ns-drafts', 'data-testid': 'start-drafts' });
  const how = h('ol', { class: 'ns-how' }, ...[...STEPS, 'send'].map((s, i) => h('li', null,
    h('span', { class: 'ns-how-num', 'aria-hidden': 'true' }, String(i + 1)),
    h('span', null, h('b', null, t(`wz.step.${s}`)), h('span', null, t(`ns.how.${s}`))))));
  const blank = h('button', { type: 'button', class: 'card ns-blank', 'data-testid': 'start-blank', onclick: () => onBlank() },
    h('span', { class: 'ns-blank-icon', 'aria-hidden': 'true' }, icon('plus', { size: 22 })),
    h('span', { class: 'ns-blank-body' },
      h('span', { class: 'ns-blank-title' }, t('ns.blank'), h('kbd', { 'aria-hidden': 'true' }, t('ns.enter'))),
      h('span', { class: 'ns-blank-text' }, t('ns.blankText'))));
  const el = h('div', { class: 'ns' },
    h('div', { class: 'ns-grid' },
      h('div', { class: 'ns-col' },
        isEmptyDraft(current) ? null : h('button', { type: 'button', class: 'card ns-continue', 'data-testid': 'start-continue', onclick: () => onContinue() },
          h('span', { class: 'ns-blank-icon', 'aria-hidden': 'true' }, icon('edit', { size: 20 })),
          h('span', { class: 'ns-blank-body' },
            h('span', { class: 'ns-blank-title' }, t('ns.continue', { name: current.description?.trim() || t('or.untitled') })),
            h('span', { class: 'ns-blank-text' }, [current.supplier?.label, t('ns.continueText')].filter(Boolean).join(' · ')))),
        blank,
        h('div', { class: 'card ns-how-card' }, h('h3', null, t('ns.howTitle')), how),
        draftsBox),
      h('section', { class: 'card ns-reuse', 'aria-labelledby': 'ns-reuse-title' },
        h('h2', { id: 'ns-reuse-title' }, icon('copy', { size: 18 }), t('ns.reuse')),
        h('p', { class: 'muted' }, t('ns.reuseText')),
        h('div', { class: 'ns-search' }, icon('search', { size: 16 }), search),
        h('div', { class: 'ns-keys', id: 'ns-search-keys' }, t('ns.keys')),
        lists)));

  const items = () => [...lists.querySelectorAll('.ns-item')];
  search.addEventListener('input', () => drawLists());
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (!search.value.trim()) onBlank();
      else items()[0]?.click();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      items()[0]?.focus();
    } else if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      search.value = '';
      drawLists();
    }
  });
  // Up and down move along the lists; up from the first goes back to the search.
  lists.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const all = items();
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && at === 0) search.focus();
    else all[Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
  });

  const pick = (source) => async (e) => {
    const btn = e.currentTarget;
    btn.setAttribute('aria-busy', 'true');
    try {
      if (await useSource(ctx, source)) onStarted();
    } finally {
      btn.removeAttribute('aria-busy');
    }
  };
  const item = (source, testId) => h('button', {
    type: 'button', class: 'ns-item', 'data-testid': testId, 'data-key': source.key, title: source.tip || null, onclick: pick(source),
  }, icon(source.iconName, { size: 16 }),
  h('span', { class: 'grow' },
    h('span', { class: 'ns-item-title' }, h('span', { class: 't' }, source.title), source.tag ? poBoostTag(source.tag) : null),
    source.subtitle ? h('span', { class: 's' }, source.subtitle) : null),
  icon('arrowRight', { size: 14, cls: 'ns-go' }));

  // Each list under its heading, what the search keeps; a few each until the user searches.
  function drawLists() {
    if (!sources) {
      clear(lists).append(h('div', { class: 'ns-msg' }, h('span', { class: 'spinner' }), t('ns.loading')));
      return;
    }
    const q = search.value.trim();
    const keep = (list) => list.filter((s) => matchesQuery(s.text, q));
    const section = (id, title, list, max, testId, { empty, tail } = {}) => {
      const shown = keep(list);
      if (q && !shown.length) return null;
      return h('div', { class: 'ns-section', 'data-testid': `start-${id}` },
        h('div', { class: 'ns-section-head' }, h('h3', null, title, shown.length ? h('span', { class: 'ns-count' }, String(shown.length)) : null), tail || null),
        ...(shown.length ? shown.slice(0, max).map((s) => item(s, testId)) : [h('div', { class: 'ns-msg' }, empty)]),
        shown.length > max ? h('div', { class: 'ns-more' }, tn('ns.more', shown.length - max)) : null);
    };
    const max = q ? 12 : 5;
    const parts = [
      sources.templatesOn ? section('templates', t('ns.templates'), sources.templates, max, 'start-template', {
        empty: t('ns.noTemplates'),
        tail: h('a', { class: 'link-btn', href: hrefOf('templates'), title: t('ns.manageTip'), 'data-testid': 'start-templates-manage' }, icon('sliders', { size: 13 }), t('ns.manage')),
      }) : null,
      sources.connected ? section('orders', t('ns.orders'), sources.orders, max, 'start-po', {
        empty: sources.ordersLoaded ? t('ns.noOrders') : h('span', null, h('span', { class: 'spinner' }), t('ns.ordersLoading')),
      }) : null,
      sources.showSent ? section('sent', t(sources.connected ? 'or.section.sent' : 'sf.sent'), sources.sent, max, 'start-sent', { empty: t('ns.noSent') }) : null,
    ].filter(Boolean);
    clear(lists).append(...parts);
    if (!sources.connected) lists.append(h('div', { class: 'ns-note', 'data-testid': 'start-signed-out' }, icon('lock', { size: 14 }), t('ns.signedOut')));
    if (q && !parts.length) lists.append(h('div', { class: 'ns-msg', 'data-testid': 'start-no-match' }, t('or.noMatch', { q })));
  }

  // The other drafts not sent yet, latest first.
  function drawDrafts() {
    clear(draftsBox);
    if (!drafts.length) return;
    const open = (d) => async (e) => {
      const btn = e.currentTarget;
      btn.setAttribute('aria-busy', 'true');
      try {
        await ctx.startNewDraft(d);
        onStarted();
      } catch (err) {
        toast(errorText(err), 'bad', 6000);
      } finally {
        btn.removeAttribute('aria-busy');
      }
    };
    draftsBox.append(h('div', { class: 'card' },
      h('div', { class: 'ns-section-head' }, h('h3', null, icon('edit', { size: 15 }), t('ns.drafts')),
        h('a', { class: 'link-btn', href: hrefOf('orders', { stage: 'drafts' }), 'data-testid': 'start-drafts-all' }, t('ns.draftsAll', { n: draftsCount }))),
      ...drafts.slice(0, 3).map((d) => h('button', { type: 'button', class: 'ns-item', 'data-testid': 'start-draft', 'data-draft': d.id, onclick: open(d) },
        icon('file', { size: 16 }),
        h('span', { class: 'grow' }, h('span', { class: 'ns-item-title' }, h('span', { class: 't' }, d.description?.trim() || t('or.untitled'))),
          h('span', { class: 's' }, [d.supplier?.label, displayMoney(draftTotal(d), lang), d.updatedAt ? relativeTime(d.updatedAt) : null].filter(Boolean).join(' · '))),
        icon('arrowRight', { size: 14, cls: 'ns-go' })))));
  }

  async function refresh() {
    const my = ++seq;
    const [found, all, history, journals] = await Promise.all([reuseSources(ctx), store.get(store.KEYS.drafts, {}), store.get(store.KEYS.history, []), store.get(store.KEYS.journals, {})]);
    if (destroyed || my !== seq) return;
    sources = found;
    const sent = (d) => journals?.[d.id] && UNSAFE_TO_RESEND.has(journals[d.id].phase);
    drafts = Object.values(all && typeof all === 'object' ? all : {})
      .filter((d) => d && d.id !== ctx.draft?.id && !isEmptyDraft(d) && !sent(d))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    // The link says as many as the Drafts tab it opens (1.99).
    draftsCount = openDrafts(all, history, journals).length;
    drawDrafts();
    drawLists();
  }

  drawLists();
  refresh();
  return {
    el,
    focus: () => search.focus({ preventScroll: true }),
    refresh,
    destroy() { destroyed = true; },
  };
}
