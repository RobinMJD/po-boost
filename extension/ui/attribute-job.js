// Long work on many POs' attributes (1.97), as a job of its own, like the export for a companion (ui/export-job.js): their
// texts read one PO after another, or changes written one PO after another. Reading says first how many POs and about how
// long, and starts only once the user agrees. Its dialog is only a view of it: closed, the job goes on and the top bar's
// chip shows how far it is, with a Stop. One job at a time, and none while an export runs.
import { h, icon } from './dom.js';
import { openModal, toast } from './components.js';
import { t, tn, errorText } from '../lib/i18n.js';
import { remember, recall } from '../lib/prefs-memory.js';
import { NOTIFY_PERMISSION } from '../lib/badge.js';
import { orderKey } from '../lib/po-key.js';

// The pace measured (ms per PO): the next estimate.
const PACE_KEYS = Object.freeze({ read: 'at.pace.read', write: 'at.pace.write' });
const PACE_MS = Object.freeze({ read: 2000, write: 6000 });
const NOTIFICATION_ID = 'po-boost-attributes';
// How many writes failing in a row end the job: Talentia, or the user's rights, would refuse the rest too.
const FAILURES = 3;

let job = null;
let chip = null;

export const attributeJobNow = () => job;
export const paceOf = (kind) => Math.min(120e3, Math.max(1, Number(recall(PACE_KEYS[kind])) || PACE_MS[kind]));
export const minutesText = (ms) => (ms < 45e3 ? t('cx.eta.soon') : tn('cx.n.minutes', Math.max(1, Math.round(ms / 60e3))));

// Whether another long job runs: said, and the asked one not started.
export function jobBusy(ctx) {
  if (!job && !ctx.exporting) return false;
  if (job) openView(ctx, job);
  else toast(t('at.job.busy'), 'info', 8000);
  return true;
}

// The top bar's chip (app.js renderTopbar): the one element, moved into each new bar.
export function mountAttributeChip(ctx, container) {
  chip ||= h('span', { class: 'cx-chip', 'data-testid': 'at-chip', hidden: true });
  container.prepend(chip);
  paintChip(ctx);
}
function paintChip(ctx) {
  if (!chip) return;
  const j = job;
  chip.hidden = !j;
  if (!j) {
    chip.replaceChildren();
    return;
  }
  const text = t(`at.chip.${j.kind}`, { done: j.done, total: j.total });
  const label = chip.querySelector('[data-testid="at-chip-text"]');
  // The same buttons all along: a click or the focus is never lost to a redraw.
  if (label && chip.dataset.job === j.id) {
    label.textContent = text;
    return;
  }
  chip.dataset.job = j.id;
  chip.replaceChildren(
    h('button', { type: 'button', class: 'pill cx-chip-open', 'data-testid': 'at-chip-open', onclick: () => openView(ctx, j) }, h('span', { class: 'spinner' }), h('span', { 'data-testid': 'at-chip-text' }, text)),
    h('button', { type: 'button', class: 'btn ghost sm', 'data-testid': 'at-chip-stop', onclick: () => stop(ctx, j) }, t('cx.stop')));
}

function start(ctx, kind, total) {
  job = {
    id: crypto.randomUUID(), kind, total, done: 0, failed: 0, stopping: false, over: false, began: Date.now(), results: [], error: null,
    listeners: new Set(), view: null, ended: null,
  };
  ctx.exporting = true;
  paintChip(ctx);
  return job;
}
const emit = (ctx, j) => {
  for (const fn of [...j.listeners]) fn(j);
  if (job === j) paintChip(ctx);
};
function stop(ctx, j) {
  j.stopping = true;
  emit(ctx, j);
}
function end(ctx, j, text, tone) {
  // The pace said next time: only from enough POs for it to mean something.
  if (j.done >= 3) remember(PACE_KEYS[j.kind], Math.round((Date.now() - j.began) / j.done));
  j.over = true;
  j.ended = { text, tone };
  if (job === j) job = null;
  ctx.exporting = false;
  paintChip(ctx);
  emit(ctx, j);
  if (!j.view) {
    toast(text, tone, 10000, { action: { label: t('at.job.details'), testId: 'at-job-details', run: () => openView(ctx, j) } });
    notify(text);
  }
  return j;
}

// Only when PO Boost is not in front, and only when the browser already lets it notify (never asked here).
async function notify(message) {
  try {
    if (document.visibilityState === 'visible' || !globalThis.chrome?.notifications) return;
    if (!(await chrome.permissions.contains({ permissions: [...NOTIFY_PERMISSION.permissions] }))) return;
    await chrome.notifications.create(NOTIFICATION_ID, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: t('app.name'), message, priority: 0 });
  } catch { /* not said: the chip and the message say it */ }
}

const etaOf = (j) => (j.total - j.done) * (j.done >= 3 ? (Date.now() - j.began) / j.done : paceOf(j.kind));

// ---------------------------------------------------------------- reading

// The attributes of `read` (POs) read in Talentia, once the user agreed to how long it takes; `gone`: POs Talentia no longer
// lists, which cannot be read (said). `onDone(job)` once over.
export function readAttributes(ctx, { read, gone = [] }, { onDone = null } = {}) {
  if (jobBusy(ctx)) return null;
  if (!read.length) {
    toast(gone.length ? tn('at.read.gone', gone.length) : t('at.read.none'), 'info', 6000);
    return null;
  }
  if (ctx.service.state.status !== 'connected') {
    toast(t('at.read.signIn'), 'info', 6000);
    return null;
  }
  const m = openModal({
    title: t('at.read.title'), size: 'md', testId: 'at-read-dialog',
    content: h('div', { class: 'cx-body' },
      h('p', { 'data-testid': 'at-read-count' }, h('b', null, `${tn('at.n.pos', read.length)} · ${minutesText(read.length * paceOf('read'))}`)),
      h('div', { class: 'banner warn', 'data-testid': 'at-read-warning' }, icon('clock'), h('div', { class: 'grow' }, t('at.read.warn'))),
      h('p', null, t('at.read.background')),
      gone.length ? h('p', { class: 'help', 'data-testid': 'at-read-gone' }, tn('at.read.gone', gone.length)) : null),
    footer: [
      h('button', { type: 'button', class: 'btn', 'data-testid': 'at-read-cancel', onclick: () => m.close() }, t('g.cancel')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'at-read-start', onclick: () => { m.close(); runRead(ctx, read, onDone); } }, t('at.read.start')),
    ],
  });
  return m;
}
async function runRead(ctx, orders, onDone) {
  if (jobBusy(ctx)) return;
  const j = start(ctx, 'read', orders.length);
  openView(ctx, j);
  let out;
  try {
    out = await ctx.attributes.readMany(orders, {
      stopped: () => j.stopping,
      onRead: ({ order, ok, error }) => {
        j.done += 1;
        if (!ok) {
          j.failed += 1;
          j.results.push({ order, state: 'failed', text: errorText(error) });
        }
        emit(ctx, j);
      },
    });
  } catch (err) {
    out = { read: j.done - j.failed, failed: j.failed, error: err };
  }
  const left = orders.length - out.read;
  const said = tn('at.read.done', out.read);
  if (out.error) end(ctx, j, `${t('at.read.failed', { error: errorText(out.error) })} ${said} ${tn('at.read.left', left)}`, 'bad');
  else end(ctx, j, left ? `${said} ${tn('at.read.left', left)}` : said, left ? 'info' : 'ok');
  onDone?.(j);
}

// ---------------------------------------------------------------- writing

// What a write that failed means for its PO: { state, text }.
export function outcomeOf(err, { keep = false } = {}) {
  if (err?.code === 'conflict') return { state: keep ? 'kept' : 'conflict', text: t(keep ? 'at.out.kept' : 'at.out.conflict'), err };
  if (err?.code === 'unsure') return { state: 'unsure', text: errorText(err), err };
  if (err?.outcome === 'unknown') return { state: 'unknown', text: t('at.out.unknown'), err };
  if (noRight(err)) return { state: 'denied', text: t('at.out.denied'), err };
  return { state: 'failed', text: errorText(err), err };
}
// Talentia refused the text: most often, the user has no right to change it.
export const noRight = (err) => err?.outcome === 'refused';

// `items` ([{ order, changes, base }], lib/talentia/attributes.js change) written one after another, already reviewed by
// the user. `keep`: a PO that turns out to hold another value keeps it. What each PO became is in job.results.
export async function writeAttributes(ctx, items, { keep = false, onDone = null } = {}) {
  if (jobBusy(ctx) || !items.length) return null;
  const j = start(ctx, 'write', items.length);
  openView(ctx, j);
  let inARow = 0;
  let last = null;
  for (const item of items) {
    if (j.stopping) break;
    let result;
    try {
      const out = await ctx.attributes.change(item.order, item.changes, { base: item.base });
      result = { state: out.state, text: t(`at.out.${out.state}`) };
      inARow = 0;
    } catch (err) {
      result = outcomeOf(err, { keep });
      if (['failed', 'denied', 'unknown'].includes(result.state)) {
        j.failed += 1;
        inARow += 1;
        last = err;
      } else inARow = 0;
    }
    j.done += 1;
    j.results.push({ order: item.order, item, ...result });
    emit(ctx, j);
    if (inARow >= FAILURES || last?.kind === 'signed_out') {
      j.error = last;
      break;
    }
  }
  for (const item of items.slice(j.done)) j.results.push({ order: item.order, item, state: 'notTried', text: t('at.out.notTried') });
  const n = (state) => j.results.filter((r) => r.state === state).length;
  const saved = n('saved') + n('unchanged');
  const other = j.results.length - saved - n('waiting');
  const parts = [tn('at.write.done', saved), n('waiting') ? tn('at.write.waiting', n('waiting')) : '', other ? tn('at.write.other', other) : ''].filter(Boolean);
  end(ctx, j, j.error ? `${t('at.write.stopped', { error: errorText(j.error) })} ${parts.join(' ')}` : parts.join(' '), j.error || j.failed ? 'bad' : other ? 'warn' : parts.length > 1 ? 'info' : 'ok');
  onDone?.(j);
  return j;
}

// ---------------------------------------------------------------- the dialog, a view of the job

const TONE = { saved: 'ok', unchanged: 'ok', waiting: 'info', kept: 'info', notTried: '', conflict: 'warn', unsure: 'warn' };

function openView(ctx, j) {
  if (j.view?.open) return j.view;
  const bar = h('progress', { 'data-testid': 'at-job-progress', 'aria-label': t(`at.job.${j.kind}`) });
  const label = h('div', { class: 'muted', 'data-testid': 'at-job-step' });
  const list = h('ul', { class: 'at-results', 'data-testid': 'at-job-results' });
  let shown = null;
  const m = openModal({
    title: t(`at.job.${j.kind}`), size: 'md', testId: 'at-job-dialog',
    onClose: () => {
      j.listeners.delete(paint);
      if (j.view === m) j.view = null;
    },
  });
  j.view = m;
  const row = (r) => h('li', { 'data-po': r.order.number, 'data-state': r.state },
    h('b', null, r.order.number), h('span', { class: 'grow ellipsis' }, r.order.description || ''),
    h('span', { class: `pill ${TONE[r.state] ?? 'bad'}` }, r.text),
    r.state === 'conflict' ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'at-result-choose', onclick: () => choose(r) }, t('at.conflict.choose')) : null);
  async function choose(r) {
    const { resolveConflict } = await import('./attributes.js');
    if (!(await resolveConflict(ctx, r.order, r.err))) return;
    Object.assign(r, { state: 'saved', text: t('at.out.saved') });
    list.replaceChildren(...j.results.map(row));
  }
  function paint() {
    bar.max = String(Math.max(1, j.total));
    bar.value = String(j.done);
    label.textContent = [t(`at.job.${j.kind}Step`, { done: j.done, total: j.total }), j.stopping && !j.over ? t('at.job.stopping') : j.done < j.total ? t('cx.eta.left', { eta: minutesText(etaOf(j)) }) : null].filter(Boolean).join(' · ');
    if (list.childElementCount !== j.results.length) list.append(...j.results.slice(list.childElementCount).map(row));
    if (j.over && shown !== 'over') {
      shown = 'over';
      m.setContent(h('div', { class: 'cx-body' }, h('div', { class: `banner ${j.ended.tone}`, role: 'status', 'data-testid': 'at-job-done' }, icon(j.ended.tone === 'ok' ? 'checkCircle' : j.ended.tone === 'bad' ? 'alert' : 'info'), h('div', { class: 'grow' }, j.ended.text)), list));
      m.setFooter([h('button', { type: 'button', class: 'btn primary', 'data-testid': 'at-job-close', onclick: () => m.close() }, t('g.close'))]);
    } else if (!shown) {
      shown = 'running';
      m.setContent(h('div', { class: 'cx-body' }, bar, label, h('p', { class: 'help' }, t('at.job.background')), list));
      m.setFooter([
        h('button', { type: 'button', class: 'btn', 'data-testid': 'at-job-hide', onclick: () => m.close() }, t('cx.hide')),
        h('button', { type: 'button', class: 'btn', 'data-testid': 'at-job-stop', onclick: () => stop(ctx, j) }, t('cx.stop')),
      ]);
    }
  }
  j.listeners.add(paint);
  paint();
  return m;
}

// `orders` once each (a PO in several lists).
export const onceEach = (orders) => [...new Map(orders.map((o) => [orderKey(o), o])).values()];
