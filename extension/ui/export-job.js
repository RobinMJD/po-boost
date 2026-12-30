// "Export for companion" as a job of its own (1.82): it goes on while the user works elsewhere in PO Boost. Its dialog is
// only a view of it: closed while Talentia's lists or the POs are being read, the job goes on and the top bar's chip
// shows how far it is (with a Stop); its count, said before any PO is read, waits for the user's click; once made, a
// file is saved, a document for a service waits to be reviewed (the chip, a message, a notification when PO Boost is
// not in front and the browser lets it notify). One job at a time.
import { h, icon } from './dom.js';
import { openModal, toast } from './components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import { todayIso } from '../lib/format.js';
import * as store from '../lib/store.js';
import { collectSnapshot, snapshotProblems, snapshotItems, exportCompanies, exportCompaniesFrom, exportOrders, exportEstimate, exportBreakdown, exportSummary, keptReadOf, scopedPick, PACE_MS, SNAPSHOT_LIMITS, EXPORT_SCHEMA } from '../lib/companion-snapshot.js';
import { exportCacheOf, withExportReads } from '../lib/export-cache.js';
import { recall } from '../lib/prefs-memory.js';
import { keepPace } from './page-choices.js';
import { exportFileName, toJsonText } from '../lib/backup.js';
import { ownersOf } from '../lib/owner.js';
import { notifyAway } from './notify.js';
import { downloadBlob } from './exports.js';
import { companionOf, snapshotServiceOf, heldOrders } from './companion.js';

// The pace measured (ms per PO read, several at once): the next export's estimate. 'cx.pace' was one at a time's.
export const PACE_KEY = 'cx.pace2';
const NOTIFICATION_ID = 'po-boost-export';
const RUNNING = new Set(['listing', 'reading']);
const OVER = new Set(['done', 'none', 'failed', 'stopped', 'cancelled']);

let job = null;
let chip = null;

// A document made for a service, not reviewed yet: lost if PO Boost reloads.
export const exportWaiting = () => job?.phase === 'done' && job.waiting;

const minutesText = (ms) => (ms < 45e3 ? t('cx.eta.soon') : tn('cx.n.minutes', Math.max(1, Math.round(ms / 60e3))));

// Another person signed in (1.100, app.js leaveForLock): the export stops, and its document is not kept.
export function dropExport(ctx) {
  const j = job;
  if (!j) return;
  j.ctrl.abort();
  j.decide?.(false);
  if (j.waiting) finish(ctx, j, 'cancelled');
}

// The top bar's chip (app.js renderTopbar): the one element, moved into each new bar.
export function mountExportChip(ctx, container) {
  chip ||= h('span', { class: 'cx-chip', 'data-testid': 'cx-chip', hidden: true });
  container.prepend(chip);
  paintChip(ctx);
}

function paintChip(ctx) {
  if (!chip) return;
  const j = job;
  if (!j || j.phase === 'ready' || (OVER.has(j.phase) && j.phase !== 'done') || (j.phase === 'done' && !j.waiting)) {
    chip.hidden = true;
    delete chip.dataset.phase;
    chip.replaceChildren();
    return;
  }
  chip.hidden = false;
  chip.dataset.phase = j.phase;
  const open = h('button', { type: 'button', class: 'pill cx-chip-open', 'data-testid': 'cx-chip-open', onclick: () => openView(ctx, j) });
  if (j.phase === 'done') {
    open.append(icon('checkCircle', { size: 14 }), t('cx.chip.review'));
    chip.replaceChildren(open, h('button', {
      type: 'button', class: 'btn ghost sm', 'data-testid': 'cx-chip-discard', title: t('cx.chip.discard'), 'aria-label': t('cx.chip.discard'),
      onclick: () => finish(ctx, j, 'cancelled'),
    }, icon('x', { size: 14 })));
    return;
  }
  const p = j.progress;
  const text = j.phase === 'listing' ? t('cx.chip.listing')
    : p && p.total ? t('cx.chip.reading', { done: p.done, total: p.total, eta: p.etaMs ? minutesText(p.etaMs) : t('cx.eta.soon') }) : t('cx.chip.starting');
  open.append(h('span', { class: 'spinner' }), h('span', { 'data-testid': 'cx-chip-text' }, text));
  chip.replaceChildren(open, h('button', {
    type: 'button', class: 'btn ghost sm', 'data-testid': 'cx-chip-stop', title: t('cx.stop'), onclick: () => j.ctrl.abort(),
  }, t('cx.stop')));
}

// The export, its dialog open. `onDoc(doc, m, textOut)` (1.75): the document made, handed over in a dialog instead of
// saved (sent to the service), `onEnd(status)`: the job over without it (canceled, stopped or failed). `service`: the
// service it is for (its scope and invoices, never another's). `schema`: the export schema (a file: EXPORT_SCHEMA).
// Asked while another job runs: the user's own click shows it; a service's request is turned down (said).
// `onProgress(p)` (1.82): each step of the reading ({ done, total, … }). `ask` (1.82, a scoped snapshot): only these
// POs ([{ po, company? }]), those of its scope; never the whole list instead.
export function exportDialog(ctx, { onDoc = null, onEnd = null, onProgress = null, service = null, schema = EXPORT_SCHEMA, ask = null } = {}) {
  if (job && !OVER.has(job.phase)) {
    if (onDoc || onEnd) {
      toast(t('cx.job.busy'), 'bad', 8000);
      onEnd?.('failed');
      return null;
    }
    return openView(ctx, job);
  }
  // POs' attributes being read or written (1.97, ui/attribute-job.js): one long job at a time.
  if (ctx.exporting) {
    toast(t('at.job.busy'), onDoc || onEnd ? 'bad' : 'info', 8000);
    onEnd?.('failed');
    return null;
  }
  job = createJob(ctx, { onDoc, onEnd, onProgress, service, schema, ask });
  const m = openView(ctx, job);
  run(ctx, job);
  return m;
}

function createJob(ctx, { onDoc, onEnd, onProgress = null, service, schema, ask = null }) {
  return {
    c: companionOf(ctx, service || snapshotServiceOf(ctx)), onDoc, onEnd, onProgress, schema, ask: Array.isArray(ask) ? ask : null, phase: 'listing', list: null, progress: null, ready: null,
    error: null, doc: null, textOut: null, saved: null, waiting: false, ended: false, view: null, ctrl: new AbortController(), decide: null,
    listeners: new Set(),
  };
}

function setPhase(ctx, j, phase, patch = {}) {
  Object.assign(j, patch, { phase });
  ctx.exporting = job === j && RUNNING.has(phase);
  emit(ctx, j);
}

function emit(ctx, j) {
  for (const fn of [...j.listeners]) fn(j);
  if (job === j) paintChip(ctx);
}

// The job over: said to whoever asked for it (unless its document was handed over), the next one may start.
function finish(ctx, j, status) {
  if (!j.ended && !j.handed) {
    j.ended = true;
    j.onEnd?.(status);
  }
  j.waiting = false;
  if (job === j) {
    job = null;
    ctx.exporting = false;
    paintChip(ctx);
  }
}

const stopped = () => Object.assign(new Error('Stopped'), { name: 'AbortError' });

async function run(ctx, j) {
  const { c } = j;
  const svc = ctx.service;
  // 1. The scope's POs, from Talentia's lists of its companies. Talentia not having said which companies the user may
  // list as PO Boost connected: asked again, else only those of the user's lists (said).
  let read;
  let companies;
  let from;
  try {
    let choices = svc.state.companyChoices || [];
    if (!c.scope.companies.length && !choices.length && svc.readCompanyChoices) choices = await svc.readCompanyChoices();
    companies = exportCompanies(c, { choices, listed: svc.companies });
    from = exportCompaniesFrom(c, { choices, listed: svc.companies });
    // Scoped: only the companies of the POs asked (all of the export's for a PO asked without its company).
    const listing = j.ask ? (j.ask.some((a) => a.company == null) ? companies : companies.filter((c) => j.ask.some((a) => String(a.company) === c))) : companies;
    read = !listing.length ? { orders: [], failed: [] } : await svc.exportLists(listing, {
      signal: j.ctrl.signal,
      onCompany: ({ company, done, total }) => {
        j.list = { company, done, total };
        emit(ctx, j);
      },
    });
    if (j.ctrl.signal.aborted) throw stopped();
  } catch (err) {
    return failed(ctx, j, err);
  }
  const all = exportOrders({ read: read.orders, failed: read.failed, held: heldOrders(ctx), companion: c });
  // Scoped: the POs asked that are in its scope, each read again now (the service asked for Talentia's figures now).
  const scoped = j.ask ? scopedPick({ asked: j.ask, companies, read: read.orders, orders: all }) : null;
  const orders = scoped ? scoped.take : all;
  const kept0 = exportCacheOf(await store.get(store.KEYS.exportCache, null).catch(() => null));
  const cache = scoped ? { ...exportCacheOf(null), last: kept0.last } : kept0;
  const now = Date.now();
  const reused = orders.filter((o) => keptReadOf(o, { service: svc, previous: cache, now })).length;
  const pace = Number(recall(PACE_KEY)) || PACE_MS;
  const est = exportEstimate(orders, pace);
  const toRead = orders.length - reused;
  const ready = {
    orders, companies, from, failed: read.failed, cache, pace, est, toRead, reused,
    etaMs: toRead * Math.min(Math.max(1, pace), 120e3), breakdown: exportBreakdown({ read: read.orders, orders, companies }), last: scoped ? null : cache.last,
    scoped,
  };
  if (!orders.length) {
    setPhase(ctx, j, 'none', { ready });
    if (!j.view) {
      toast(t(j.ask ? 'cx.scoped.none' : 'cx.none'), 'info', 6000);
      finish(ctx, j, 'cancelled');
    }
    return undefined;
  }
  // 2. Said before any PO is read: one click to go on, or not (the dialog shown again if it was closed).
  setPhase(ctx, j, 'ready', { ready });
  if (!j.view) openView(ctx, j);
  const go = await new Promise((resolve) => { j.decide = resolve; });
  j.decide = null;
  if (!go) {
    setPhase(ctx, j, 'cancelled');
    return finish(ctx, j, 'cancelled');
  }
  // 3. Each PO's lines and history: several at once, those unchanged since taken again.
  j.ctrl = new AbortController();
  setPhase(ctx, j, 'reading', { progress: { done: 0, total: orders.length, read: 0, reused, toRead, etaMs: ready.etaMs } });
  let doc;
  const began = Date.now();
  let kept = kept0;
  try {
    doc = await collectSnapshot({
      service: svc, orders, companion: c, settings: ctx.settings, today: todayIso(), schema: j.schema, owners: ownersOf(ctx),
      lastRead: (o) => ctx.ownership?.lastRead?.(o) || null, linksOf: (o) => ctx.links?.forSnapshot(o) || null,
      busy: () => !!ctx.sending || ctx.attaching > 0, signal: j.ctrl.signal, previous: cache, pace, generator: { version: ctx.version || '' },
      pos: scoped ? scoped.pos : null,
      onReads: (reads) => {
        kept = withExportReads(kept, reads, { last: scoped ? null : exportSummary({ orders, companies }) });
        store.set(store.KEYS.exportCache, kept).catch(() => {});
      },
      onProgress: (p) => {
        j.progress = p;
        emit(ctx, j);
        j.onProgress?.(p);
      },
    });
    // The pace said next time: only from enough POs read for it to mean something.
    const readNow = j.progress?.read || 0;
    if (readNow >= 3) await keepPace(PACE_KEY, (Date.now() - began) / readNow).catch(() => {});
    // Another person signed in while the last PO was read (1.100): made for its owner, so for nobody now.
    if (!(await store.stillOurs())) throw stopped();
  } catch (err) {
    return failed(ctx, j, err);
  }
  const textOut = toJsonText(doc);
  if (snapshotProblems(doc).length || new TextEncoder().encode(textOut).length > SNAPSHOT_LIMITS.bytes) {
    return failed(ctx, j, null, t('cx.tooLarge', { items: snapshotItems(doc), max: SNAPSHOT_LIMITS.items }));
  }
  if (!j.onDoc) {
    const name = exportFileName(t('cx.file'));
    try {
      await downloadBlob(name, new Blob([textOut], { type: 'application/json' }));
    } catch (err) {
      return failed(ctx, j, err instanceof store.StaleDataError ? stopped() : err);
    }
    setPhase(ctx, j, 'done', { doc, textOut, saved: name });
    if (!j.view) {
      toast(t('cx.saved', { name }), 'ok', 8000);
      notifyAway(NOTIFICATION_ID, t('cx.notify.saved', { name: c.name }));
      finish(ctx, j, 'done');
    }
    return undefined;
  }
  // For a service: reviewed in the dialog, now or once the user comes back to it.
  setPhase(ctx, j, 'done', { doc, textOut, waiting: !j.view });
  if (j.view) return handOver(ctx, j, j.view);
  toast(t('cx.ready', { name: c.name }), 'ok', 15000, { action: { label: t('cx.chip.review'), testId: 'cx-ready-review', run: () => openView(ctx, j) } });
  notifyAway(NOTIFICATION_ID, t('cx.notify.ready', { name: c.name }));
  return undefined;
}

function failed(ctx, j, err, text = null) {
  const stop = err?.name === 'AbortError';
  setPhase(ctx, j, stop ? 'stopped' : 'failed', { error: text || (stop ? t('cx.stopped') : t('cx.failed', { error: errorText(err) })) });
  if (!j.view) {
    toast(j.error, stop ? 'info' : 'bad', 8000);
    finish(ctx, j, stop ? 'cancelled' : 'failed');
  }
}

async function handOver(ctx, j, m) {
  j.handed = true;
  j.waiting = false;
  m.detach();
  finish(ctx, j, 'done');
  if (!(await store.stillOurs())) {
    m.close();
    j.onEnd?.('cancelled');
    return;
  }
  j.onDoc(j.doc, m, j.textOut);
}

// ---------------------------------------------------------------- the dialog, a view of the job

function openView(ctx, j) {
  if (j.view?.open) return j.view;
  // Done for a service: the review in a dialog of its own.
  if (j.phase === 'done' && j.onDoc) {
    const m = openModal({ title: t('cx.title', { name: j.c.name }), size: 'md', testId: 'cx-dialog' });
    m.detach = () => {};
    handOver(ctx, j, m);
    return m;
  }
  const bar = h('progress', { 'data-testid': 'cx-progress', 'aria-label': t('cx.listing') });
  const label = h('div', { class: 'muted', 'data-testid': 'cx-step' }, t('cx.starting'));
  let shown = null;
  const m = openModal({
    title: t('cx.title', { name: j.c.name }), size: 'md', testId: 'cx-dialog',
    onClose: () => {
      j.listeners.delete(paint);
      if (j.view === m) j.view = null;
      // Closed at the count: not to go on. While reading: the job goes on (the chip). Over: done with.
      if (j.phase === 'ready') j.decide?.(false);
      else if (OVER.has(j.phase) && !j.waiting) finish(ctx, j, j.phase === 'done' ? 'done' : j.phase === 'failed' ? 'failed' : 'cancelled');
    },
  });
  j.view = m;
  m.detach = () => {
    j.listeners.delete(paint);
    if (j.view === m) j.view = null;
  };
  const close = () => h('button', { type: 'button', class: 'btn primary', 'data-testid': 'cx-close', onclick: () => m.close() }, t('g.close'));
  const hide = () => h('button', { type: 'button', class: 'btn', 'data-testid': 'cx-hide', title: t('cx.hideTip'), onclick: () => m.close() }, t('cx.hide'));
  const stopBtn = () => h('button', { type: 'button', class: 'btn', 'data-testid': 'cx-stop', onclick: () => j.ctrl.abort() }, t('cx.stop'));
  function paint() {
    if (j.phase === 'listing') {
      const l = j.list;
      if (l) {
        bar.max = String(Math.max(1, l.total));
        bar.value = String(l.done);
        label.textContent = l.company ? t('cx.listStep', { company: l.company, done: l.done + 1, total: l.total }) : t('cx.starting');
      }
      if (shown === 'listing') return;
      shown = 'listing';
      m.setContent(h('div', { class: 'cx-body', 'data-testid': 'cx-listing' }, h('p', null, t('cx.listing')), bar, label, h('p', { class: 'help' }, t('cx.background'))));
      m.setFooter([hide(), stopBtn()]);
      return;
    }
    if (j.phase === 'reading') {
      const p = j.progress;
      if (p) {
        bar.max = String(Math.max(1, p.total));
        bar.value = String(p.done);
        label.textContent = p.done >= p.total ? t('cx.making') : [
          t('cx.progress', { done: p.done, total: p.total }), p.reused ? tn('cx.n.reused', p.reused) : null, p.etaMs ? t('cx.eta.left', { eta: minutesText(p.etaMs) }) : null,
        ].filter(Boolean).join(' · ');
      }
      if (shown === 'reading') return;
      shown = 'reading';
      m.setContent(h('div', { class: 'cx-body', 'data-testid': 'cx-reading' }, h('p', null, t('cx.reading')), bar, label, h('p', { class: 'help' }, t('cx.background'))));
      m.setFooter([hide(), stopBtn()]);
      return;
    }
    if (shown === j.phase) return;
    shown = j.phase;
    if (j.phase === 'ready' || j.phase === 'none') {
      m.setContent(countView(j.ready, j.phase === 'none'));
      m.setFooter(j.phase === 'none' ? [close()] : [
        h('button', { type: 'button', class: 'btn', 'data-testid': 'cx-cancel', onclick: () => m.close() }, t('g.cancel')),
        h('button', { type: 'button', class: 'btn primary', 'data-testid': 'cx-start', onclick: () => j.decide?.(true) }, t(j.ready.failed.length ? 'cx.startAnyway' : 'cx.start')),
      ]);
      return;
    }
    if (j.phase === 'failed' || j.phase === 'stopped') {
      m.setContent(h('div', { class: `banner ${j.phase === 'stopped' ? 'info' : 'bad'}`, 'data-testid': 'cx-failed' }, icon(j.phase === 'stopped' ? 'info' : 'alert'), h('div', { class: 'grow' }, j.error)));
      m.setFooter([close()]);
      return;
    }
    if (j.phase === 'done' && !j.onDoc) {
      const doc = j.doc;
      const exact = doc.receiptLines.filter((x) => x.confidence === 'exact').length;
      m.setContent(h('div', { class: 'banner ok', 'data-testid': 'cx-done' }, icon('checkCircle'),
        h('div', { class: 'grow' }, h('div', null, t('cx.saved', { name: j.saved })),
          h('div', { class: 'muted' }, [tn('cx.n.pos', doc.pos.length), tn('cx.n.lines', doc.lines.length), tn('cx.n.receipts', doc.receipts.length),
            t('cx.n.receiptLines', { exact, inferred: doc.receiptLines.length - exact }), doc.invoices ? tn('cx.n.invoices', doc.invoices.length) : null].filter(Boolean).join(' · ')),
          h('div', { class: 'muted' }, t('cx.give', { name: j.c.name })))));
      m.setFooter([close()]);
    }
  }
  j.listeners.add(paint);
  paint();
  return m;
}

// What the export covers and why, before any PO is read (1.82): its POs, suppliers and time; where its companies come
// from; by company, what Talentia listed and what is in its scope; by where Talentia lists them; what is taken again;
// what the last export covered when it differs; any company whose lists could not all be read.
function countView(r, none) {
  const b = r.breakdown;
  const partial = r.failed.map(({ company, error }) => h('li', { 'data-testid': 'cx-partial-company', 'data-company': company },
    t('cx.partialCompany', { company }), error ? h('span', { class: 'muted' }, ` (${errorText(error)})`) : null));
  const partialBox = partial.length ? h('div', { class: 'banner warn', 'data-testid': 'cx-partial' }, icon('alert'),
    h('div', { class: 'grow' }, h('div', null, t('cx.partial')), h('ul', null, ...partial))) : null;
  const fromBox = r.from === 'listed' ? h('div', { class: 'banner warn', 'data-testid': 'cx-from-listed' }, icon('alert'),
    h('div', { class: 'grow' }, t('cx.from.listed', { companies: r.companies.join(', ') }))) : null;
  const sources = Object.entries(b.sources).filter(([, n]) => n).map(([k, n]) => tn(`cx.src.${k}`, n)).join(', ');
  const why = h('p', { 'data-testid': 'cx-why' }, t(`cx.why.${r.from === 'scope' ? 'scope' : 'all'}`, { companies: tn('cx.n.companies', r.companies.length) }),
    sources ? ` ${t('cx.why.sources', { sources })}` : '', ' ', t('cx.why.filters'));
  const byCompany = h('details', { class: 'cx-breakdown', 'data-testid': 'cx-breakdown' }, h('summary', null, t('cx.byCompany')),
    h('ul', null, ...b.companies.map((x) => h('li', { 'data-company': x.company }, t('cx.companyRow', { company: x.company, pos: tn('cx.n.pos', x.inScope), listed: x.listed })))));
  const outside = b.outside ? h('p', { class: 'help', 'data-testid': 'cx-outside' }, tn('cx.outside', b.outside)) : null;
  const last = r.last && Number.isFinite(r.last.at) ? lastLine(r) : null;
  if (r.scoped) return scopedView(r, none, partialBox);
  if (none) {
    return h('div', { class: 'cx-body' }, h('div', { class: 'banner info', 'data-testid': 'cx-none' }, icon('info'), h('div', { class: 'grow' }, t('cx.none'))),
      fromBox, why, byCompany, partial.length ? h('ul', { class: 'cx-partial', 'data-testid': 'cx-partial' }, ...partial) : null, last);
  }
  const minutes = r.toRead ? minutesText(r.etaMs) : t('cx.eta.soon');
  return h('div', { class: 'cx-body', 'data-testid': 'cx-ready' },
    h('p', { 'data-testid': 'cx-count' }, h('b', null, [tn('cx.n.pos', r.est.pos), tn('cx.n.suppliers', r.est.suppliers), minutes].join(' · '))),
    fromBox, why,
    r.reused ? h('p', { 'data-testid': 'cx-reuse' }, t('cx.reuse', { read: tn('cx.n.toRead', r.toRead), reused: tn('cx.n.unchanged', r.reused) })) : null,
    outside, byCompany, last, partialBox,
    h('p', { class: 'help' }, t('cx.background')));
}

// A scoped snapshot (1.82): the POs asked that it reads, and those left out with why (never sent); none: nothing sent.
function scopedView(r, none, partialBox) {
  const { take, outside } = r.scoped;
  const left = outside.length ? h('div', { class: 'banner warn', 'data-testid': 'cx-scoped-outside' }, icon('alert'), h('div', { class: 'grow' },
    h('div', null, tn('cx.scoped.outside', outside.length)),
    h('ul', null, ...outside.map((o) => h('li', { 'data-testid': 'cx-scoped-out', 'data-po': o.po, 'data-why': o.why },
      t(`cx.scoped.why.${o.why}`, { po: o.po, company: o.company || '—' })))))) : null;
  if (none) {
    return h('div', { class: 'cx-body' }, h('div', { class: 'banner info', 'data-testid': 'cx-scoped-none' }, icon('info'),
      h('div', { class: 'grow' }, t('cx.scoped.none'))), left, partialBox);
  }
  return h('div', { class: 'cx-body', 'data-testid': 'cx-ready' },
    h('p', { 'data-testid': 'cx-count' }, h('b', null, [tn('cx.n.pos', take.length), minutesText(r.etaMs)].join(' · '))),
    h('p', { 'data-testid': 'cx-scoped' }, t('cx.scoped.what', { pos: take.map((o) => `${o.number} (${o.company})`).join(', ') })),
    left, partialBox, h('p', { class: 'help' }, t('cx.background')));
}

// The last export, when this one does not cover the same: how many POs then, and the companies read then and not now.
function lastLine(r) {
  const l = r.last;
  const gone = (l.companies || []).filter((c) => !r.companies.includes(c));
  if (l.pos === r.orders.length && !gone.length) return null;
  return h('div', { class: 'banner info', 'data-testid': 'cx-last' }, icon('info'), h('div', { class: 'grow' },
    h('div', null, t('cx.last', { date: todayIso(new Date(l.at)), pos: tn('cx.n.pos', l.pos), companies: tn('cx.n.companies', (l.companies || []).length) })),
    gone.length ? h('div', { 'data-testid': 'cx-last-gone' }, t('cx.lastGone', { companies: gone.join(', ') })) : null));
}
