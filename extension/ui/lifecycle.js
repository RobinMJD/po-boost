// A purchase order's progress on screen, from lib/lifecycle.js: a compact cell for lists (where it is, a progress bar,
// who it waits for, the user's next action) and a vertical timeline for PO details and the send result.
// All text goes through textContent; links come from VdocService (checked ids on the configured VDoc origin).
import { h, icon, keepFocus } from './dom.js';
import { busyClick, linkButton, dataWait } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { VDOC_FAILED } from '../lib/vdoc/settings.js';
import { displayMoney, displayDate, todayIso, dateFormat, localeOf } from '../lib/format.js';
import { poLifecycle } from '../lib/lifecycle.js';
import { isOn } from '../lib/features.js';
import { monthsOfOrder, validationDayOf, alertDaysOf, yearEndDayOf } from '../lib/receipt-months.js';
import { financeOf } from '../lib/insights.js';
import { stageOf, closedLife } from '../lib/stages.js';
import { lockMark } from './receipt-lock.js';
import { savedPeriodOf } from './pace.js';
import { nameOfLogin } from './people.js';

const dates = (opts) => dateFormat(localeOf(getLanguage()), opts);
const money = (n) => displayMoney(n, getLanguage());

// "26 Nov, 18:34" (with the year when it is not this one), or "27 Nov 2026" for a date without time.
export function whenText(at) {
  if (!at?.ts) return '';
  const date = new Date(at.ts);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  const opts = at.time
    ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(thisYear ? {} : { year: 'numeric' }) }
    : { day: 'numeric', month: 'short', year: 'numeric' };
  return dates(opts).format(date);
}

// "18:34": the time of day of `ts`.
export const timeOf = (ts) => dates({ hour: '2-digit', minute: '2-digit' }).format(ts);
// A month ('yyyy-mm') by its name, in full or short ("November", "Nov").
export const monthName = (ym, month = 'long') => dates({ month }).format(new Date(`${ym}-01T00:00:00`));
// A day ('yyyy-mm-dd') as "5 Dec".
export const dayMonth = (iso) => dates({ day: 'numeric', month: 'short' }).format(new Date(`${iso}T00:00:00`));

// What lib/lifecycle.js needs from VDoc for this PO. VDoc only knows POs the user takes part in: for a colleague's PO
// it is not asked, unless it said something.
// `period`: the period the user set for the PO, if any (this month's receipt uses it; without the pace against time, no
// period is used).
export function lifeOf(ctx, { order = null, sent = null, history = null, compared = 'full', period = null } = {}) {
  const vdoc = ctx.vdoc?.enabled ? ctx.vdoc : null;
  const approval = order && vdoc ? vdoc.approval(order.number, order.company) : null;
  const status = !vdoc || !order || (order.mine === false && !approval) ? 'disabled' : vdoc.state.status;
  return poLifecycle({
    order, sent, approval, history, compared, vdoc: status, isMe: (name) => !!vdoc?.isMe(name),
    // The period the user set counts wherever the caller does not say it (ctx.periods, as app.js keeps them).
    today: todayIso(), period: isOn(ctx.settings, 'pace') ? period || (order ? savedPeriodOf(ctx.periods, order) : null) : false,
    months: order ? monthsOfOrder(ctx.receiptMonths, order) : null, validationDay: validationDayOf(ctx.settings), alertDays: alertDaysOf(ctx.settings),
    receiptDue: receiptDueOf(ctx.settings),
  });
}

// When a month's receipts are due (lib/receipt-months.js receiptDueDay): the fiscal year's start (Settings & help →
// Finance) and its last month's earlier day (1.58).
export const receiptDueOf = (settings) => ({ fyStart: financeOf(settings).fyStart, yearEndDay: yearEndDayOf(settings) });

// A title's or hint's values as shown: a month by its name, days as dates, amounts in the user's money format.
// Months ('yyyy-mm') by name: `month`, `prev` in full, `mon`, `prevMon` short; days of the month's receipt ("5 Dec").
// One cell reads the same values some ten times (its title, tooltip, advice): each object is shown once per language
// (1.64.1), frozen as it is shared.
const shownOf = new WeakMap();
function shown(params = {}) {
  const lang = getLanguage();
  const keep = params && typeof params === 'object';
  const kept = keep ? shownOf.get(params) : null;
  if (kept?.lang === lang) return kept.out;
  const out = { ...params };
  for (const [k, form] of [['month', 'long'], ['prev', 'long'], ['mon', 'short'], ['prevMon', 'short']]) {
    if (/^\d{4}-\d{2}$/.test(out[k] || '')) out[k] = monthName(out[k], form);
  }
  for (const k of ['received', 'amount', 'left', 'missing']) if (typeof out[k] === 'number') out[k] = money(out[k]);
  for (const k of ['last', 'start', 'end', 'closedOn', 'date']) if (/^\d{4}-\d{2}-\d{2}/.test(out[k] || '')) out[k] = displayDate(out[k], lang);
  for (const k of ['dueBy', 'until', 'from', 'marked', 'safe']) if (/^\d{4}-\d{2}-\d{2}$/.test(out[k] || '')) out[k] = dayMonth(out[k]);
  // Who received: their name when known (1.66, ui/people.js).
  out.by = out.by === '' ? '—' : out.by ? nameOfLogin(out.by) : out.by;
  Object.freeze(out);
  if (keep) shownOf.set(params, { lang, out });
  return out;
}

// What a PO's state for this month's receipt means, for the cell's tooltip; with its latest receipt and what to do about
// it (1.57: a receipt due soon) unless `last` or `advice` is false (said apart).
// `amounts` false: without what is received so far, nor the last receipt (a PO's page shows them in its key figures).
export function hintText(life, { advice = true, last = true, amounts = true } = {}) {
  if (!life?.hint) return '';
  return [t(life.hint.key, shown(life.hint.params)), amounts ? soFarText(life) : '', last && amounts ? lastText(life) : '', advice ? adviceText(life) : ''].filter(Boolean).join(' ');
}

export const adviceText = (life) => (life?.advice ? t(life.advice.key, shown(life.advice.params)) : '');
const lastText = (life) => (['due', 'notRequired', 'missing', 'received'].includes(life?.month) && life.hint?.params.last ? t('lc.hint.last', shown(life.hint.params)) : '');
// What is received so far, after the states that say it.
const SO_FAR = new Set(['lc.hint.due', 'lc.hint.dueYearEnd', 'lc.hint.overdue', 'lc.hint.received', 'lc.hint.notRequired']);
const soFarText = (life) => (SO_FAR.has(life?.hint?.key) && life.hint.params.amount != null ? t('lc.hint.soFar', shown(life.hint.params)) : '');

// A cell's tooltip (ui/tooltip.js), laid out (1.61): the state as its title, in its color; what it means; its latest
// receipt, quieter; what to do, set apart. Or `text` as it is (an approval's levels). Returns all of it in one text, for
// screen readers.
const TIP_PARTS = ['tipTitle', 'tipMeta', 'tipAdvice', 'tipTone', 'tipKind'];
function stateTip(el, life, text = null) {
  for (const k of TIP_PARTS) delete el.dataset[k];
  const said = text ?? hintText(life);
  if (!said) {
    delete el.dataset.tip;
    return '';
  }
  if (text != null) {
    el.dataset.tip = text;
    return said;
  }
  Object.assign(el.dataset, { tip: hintText(life, { advice: false, last: false }), tipTitle: phaseText(life), tipTone: life.tone, tipKind: 'rich' });
  const meta = lastText(life);
  const advice = adviceText(life);
  if (meta) el.dataset.tipMeta = meta;
  if (advice) el.dataset.tipAdvice = advice;
  return said;
}

// "Waiting for Jane ROE", "Waiting for you", "Waiting for you, Jane ROE". A name never breaks across lines.
export function whoText(ctx, names) {
  const isMe = (n) => !!ctx.vdoc?.isMe(n);
  const mine = names.filter(isMe);
  if (mine.length && mine.length === names.length) return t('vd.waitingYou');
  const others = names.filter((n) => !isMe(n)).map((n) => n.replace(/ /g, '\u00a0'));
  return t('vd.waitingFor', { names: [...(mine.length ? [t('vd.you')] : []), ...others].join(', ') });
}

export function noteText(note) {
  if (!note) return '';
  if (note.text) return note.text;
  const p = { ...(note.params || {}) };
  for (const k of ['received', 'amount', 'missing']) if (typeof p[k] === 'number') p[k] = money(p[k]);
  if (typeof p.when === 'number') p.when = whenText({ ts: p.when, time: false });
  return t(note.key, p);
}

export const phaseText = (life) => (life.title.count != null ? tn(life.title.key, life.title.count, shown(life.title.params)) : t(life.title.key, shown(life.title.params)));

// Where a PO is, as an order for sorting a list by progress: from what needs checking, through entry and approval, to
// this month's receipt (late, due, received, not started) and fully received; sends Talentia does not list last.
const PHASE_RANKS = Object.freeze({ attention: 0, refused: 1, entry: 2, approval: 3, email: 4, approved: 5, receipt: 5, partial: 5, done: 10 });
const MONTH_RANKS = Object.freeze({ missing: 5, blocked: 5, late: 6, due: 7, notRequired: 8, received: 8, auto: 8, notStarted: 9, complete: 10 });
export const progressRank = (life) => (life?.month ? MONTH_RANKS[life.month] : PHASE_RANKS[life?.phase]) ?? 11;

export function phaseChip(life) {
  // Received automatically by Talentia (1.78): said beside how it stands, explained on hover.
  const auto = life.auto ? { 'data-tip': t('auto.help'), 'data-auto': 'true' } : {};
  return h('span', { class: `lc-chip ${life.tone}`, 'data-testid': 'po-phase', 'data-phase': life.phase, ...auto }, h('span', { class: 'lc-dot', 'aria-hidden': 'true' }), phaseText(life),
    life.auto && life.month !== 'auto' ? ` · ${t('auto.short')}` : '');
}

// A send imported from a file was made elsewhere: its tag says so.
export function poBoostTag(sent) {
  const when = sent?.sentAt ? whenText({ ts: sent.sentAt, time: true }) : '';
  const title = sent?.importedAt ? t('or.poBoostTipImported', { when: when || '—' }) : when ? t('or.poBoostTip', { when }) : t('or.poBoostTipNoDate');
  return h('span', { class: 'pb-tag', title, 'data-testid': 'poboost-tag', 'data-imported': sent?.importedAt ? '1' : null },
    icon('sparkles', { size: 11 }), t(sent?.importedAt ? 'or.poBoostImported' : 'or.poBoost'));
}

// Where the user acts on a PO in VDoc: their own task on it when VDoc listed one, else its page.
export const vdocActionUrl = (ctx, life) => ctx.vdoc?.taskUrl(life.task, life.docId) || ctx.vdoc?.documentUrl(life.docId) || ctx.config?.vdocOrdersUrl || null;

// PO Boost prepares this PO's e-mail to the supplier and has VDoc send it (1.101, ui/vdoc-mail.js).
export const mailOffered = (ctx, life, order) => life?.next === 'email' && !!life.docId && !!order && !!ctx.vdocMail?.offered;

export const mailButton = (ctx, order, testId) => h('button', {
  type: 'button', class: 'btn sm primary', title: t('ms.actionTip'), 'data-testid': testId, onclick: () => ctx.openMail(order),
}, icon('send', { size: 14 }), t('ms.action'));

// The user's next action on a PO: their e-mail to the supplier, a link to its VDoc task (or page) when it is their turn
// there, or "Check status" for a send PO Boost could not confirm.
function nextAction(ctx, life, onCheck, order) {
  if (mailOffered(ctx, life, order)) return mailButton(ctx, order, 'lc-next');
  if (life.next === 'email' || life.next === 'approve') {
    const href = vdocActionUrl(ctx, life);
    if (!href) return null;
    return linkButton({
      href, label: t(`lc.next.${life.next}`), iconName: life.next === 'email' ? 'send' : 'check', cls: 'btn sm primary', title: t(`lc.next.${life.next}Tip`), testId: 'lc-next',
    });
  }
  if (life.next === 'check' && onCheck) {
    return h('button', { type: 'button', class: 'btn sm', 'data-testid': 'lc-next', onclick: busyClick(onCheck) }, icon('refresh', { size: 14 }), t('or.check'));
  }
  return null;
}

const talentiaStatus = (life) => (life.byId.created.status === 'attention' ? 'attention' : life.byId.submitted.status);

// Four segments, like the four things a PO goes through: in Talentia, approval (one per level), supplier e-mail, receipt.
function progressBar(life) {
  const { approval, email, receipt } = life.byId;
  const talentia = talentiaStatus(life);
  const seg = (status) => h('span', { class: `lc-seg ${status}` });
  return h('div', { class: 'lc-bar', 'aria-hidden': 'true' },
    seg(talentia),
    approval.levels?.length > 1 ? h('span', { class: 'lc-group' }, ...approval.levels.map((l) => seg(l.status))) : seg(approval.status),
    seg(email.status), seg(receipt.status));
}

const cells = new WeakMap();

// A PO's status in a list: phase, progress bar (Talentia POs), who it waits for (or why that is unknown), next action.
// `src`: { order, sent, compared }; `onCheck`: re-checks PO Boost's send record.
export function lifecycleCell(ctx, src, { onCheck = null } = {}) {
  return liveCell(ctx, '', src, fillCell, { onCheck });
}

// A cell drawn from a PO's lifecycle by `fill(ctx, el)`, kept for updates in place.
function liveCell(ctx, cls, src, fill, extra = {}) {
  const el = h('div', { class: `lc ${cls}`.trim(), 'data-testid': 'lc' });
  cells.set(el, { src, fill, ...extra });
  fill(ctx, el);
  return el;
}

// Updates the cells in place when VDoc says more: rows, and the buttons in them, stay as they are.
export function updateLifecycleCells(ctx, root) {
  for (const el of root.querySelectorAll('.lc')) {
    const cell = cells.get(el);
    if (cell) cell.fill(ctx, el);
  }
}

// The same, each table's cells on their own (1.100.2): a press holds them, the control focused in one keeps the focus, and
// a list open elsewhere on the page does not stop them. Once per table, not per cell: a list may show 20,000.
export function redrawLifecycleCells(ctx, root) {
  for (const rows of root.querySelectorAll('tbody')) {
    if (rows.querySelector('.lc')) keepFocus(rows, () => updateLifecycleCells(ctx, rows));
  }
}

function markCell(el, life) {
  el.dataset.phase = life.phase;
  el.dataset.tone = life.tone;
  if (life.month) el.dataset.month = life.month;
  else delete el.dataset.month;
}

// The cell's title: where the PO is, with what the tooltip says for screen readers.
const cellTitle = (life, said) => h('div', { class: 'lc-title' }, h('span', { class: 'lc-dot', 'aria-hidden': 'true' }), h('span', null, phaseText(life)),
  said ? h('span', { class: 'sr-only' }, `. ${said}`) : null);

// The same next action keeps its node (a running "Check status" stays busy).
function keepNext(ctx, el, life, onCheck, order) {
  const kind = mailOffered(ctx, life, order) ? 'mail' : life.next || '';
  const old = el.querySelector(':scope > .lc-next');
  const next = old && old.dataset.kind === kind ? old : kind ? nextAction(ctx, life, onCheck, order) : null;
  if (!next) return null;
  next.classList.add('lc-next');
  next.dataset.kind = kind;
  if (next === old && next.tagName === 'A') next.href = vdocActionUrl(ctx, life) || next.href;
  return next;
}

const DAY_MS = 864e5;
const daysSince = (at) => (at?.ts ? Math.floor((Date.now() - at.ts) / DAY_MS) : null);

// Where the approval stands, in words, for the approval cell's tooltip: VDoc's own words, then each level with its
// approver and where it stands.
function approvalTip(ctx, life, src) {
  const approval = src.order && ctx.vdoc?.enabled ? ctx.vdoc.approval(src.order.number, src.order.company) : null;
  const lines = [];
  if (approval?.state) lines.push(t('lc.vdocState', { state: [approval.state, approval.step && approval.step !== approval.state ? approval.step : ''].filter(Boolean).join(' · ') }));
  for (const l of life.byId?.approval?.levels || []) {
    lines.push(t('lc.tip.level', { n: l.level, name: l.name || l.who.join(', ') || '—', status: levelStatus(ctx, l) }));
  }
  if (life.phase === 'email') lines.push(t('lc.tip.email'));
  if (!lines.length && life.note) lines.push(noteText(life.note));
  return lines.join('\n');
}

// In approval (Purchase orders): where the PO is, one mark per approval level, who it waits for and for how long, or
// why that is unknown, and the user's next action. The tooltip says each level.
export function approvalCell(ctx, src, { onCheck = null } = {}) {
  return liveCell(ctx, 'lc-approval', src, fillApproval, { onCheck });
}

function fillApproval(ctx, el) {
  const { src, onCheck } = cells.get(el);
  const life = lifeOf(ctx, src);
  markCell(el, life);
  const tip = approvalTip(ctx, life, src);
  if (tip) el.dataset.tip = tip;
  else delete el.dataset.tip;
  const parts = [cellTitle(life, tip.replace(/\n/g, '. '))];
  const levels = life.byId?.approval?.levels || [];
  if (src.order && levels.length) {
    parts.push(h('div', { class: 'lc-levels', 'aria-hidden': 'true' }, ...levels.map((l) => h('span', { class: `lc-pip ${l.status}` })),
      h('span', { class: `lc-pip mail ${life.byId.email.status}` }, icon('send', { size: 9 }))));
  }
  const step = life.phase === 'approval' ? life.byId.approval : null;
  if (life.who.length) {
    const approval = src.order && ctx.vdoc?.enabled ? ctx.vdoc.approval(src.order.number, src.order.company) : null;
    const stale = approval && VDOC_FAILED.includes(ctx.vdoc.state.status);
    const days = daysSince(step?.since);
    parts.push(h('div', { class: `lc-who${life.me ? ' me' : ''}${stale ? ' stale' : ''}`, 'data-testid': 'lc-who', title: stale ? t('lc.asOf', { time: timeOf(approval.at) }) : null },
      icon('clock', { size: 12 }), h('span', null, whoText(ctx, life.who), days ? h('span', { class: 'lc-days' }, ` · ${tn('lc.forDays', days)}`) : null)));
  } else if (life.note) {
    // VDoc being read: said, with a small turning icon where what it says will show (1.49).
    const loading = life.note.key === 'lc.note.vdocLoading';
    parts.push(h('div', { class: `lc-note${loading ? ' loading' : ''}`, 'data-testid': 'lc-note' }, loading ? dataWait(noteText(life.note), { testId: 'lc-wait' }) : null, h('span', null, noteText(life.note))));
  }
  const next = keepNext(ctx, el, life, onCheck, src.order);
  el.replaceChildren(...parts, ...(next ? [next] : []));
}

// Active (Purchase orders): this month's receipt (received, to receive, missing, not required…) and the PO's latest
// receipt, by whom. The tooltip says what the state means.
export function monthCell(ctx, src) {
  return liveCell(ctx, 'lc-month', src, fillMonth);
}

function fillMonth(ctx, el) {
  const { src } = cells.get(el);
  const life = lifeOf(ctx, src);
  markCell(el, life);
  const tip = stateTip(el, life);
  const raw = src.order?.raw || {};
  const last = String(raw.dateReception || '').slice(0, 10);
  const by = nameOfLogin(raw.receptionBy);
  // The latest receipt in two parts that never break inside: "Last 27 Nov" and "· jdoe" (the year only when not this one).
  const sub = last && (Number(src.order?.received) || 0) > 0
    ? [h('span', null, t('lc.lastShort', { when: shortDay(last) })), by ? h('span', null, ` · ${by}`) : null]
    : [t('lc.noReceiptYet')];
  el.replaceChildren(...[monthTitle(life, tip), lockMark(ctx, src.order),
    h('div', { class: 'lc-note lc-last', 'data-testid': 'lc-last', title: last ? t(by ? 'lc.lastReceiptBy' : 'lc.lastReceipt', { when: displayDate(last, getLanguage()), by }) : null }, ...sub)].filter(Boolean));
}

// This month's receipt in a few words that stay together ("To receive · Nov"); how long is left goes in a badge of its
// own ("2 days left", "until 30 Nov"), which moves under them as a whole when the column is narrow.
function monthTitle(life, said) {
  const key = life.title?.key;
  const params = shown(life.title?.params || {});
  // Days left; under a day before the month ends (Paris time), hours, then minutes (1.54).
  const left = { days: 'lc.daysLeft', hours: 'lc.hoursLeft', minutes: 'lc.minutesLeft' }[life.title?.unit];
  const [text, badge] = String(key).startsWith('lc.month.dueSoon') && left ? [t('lc.month.due', params), tn(left, life.title.count)]
    : key === 'lc.month.overdue' ? [t('lc.month.due', params), t('lc.overdueShort', params)]
      : key === 'lc.month.missing' ? [t('lc.month.missingShort', params), t('lc.untilShort', params)]
        : key === 'lc.month.missingLate' ? [t('lc.month.missingShort', params), t('lc.missingLateShort', params)]
      : [phaseText(life), null];
  return h('div', { class: 'lc-title' }, h('span', { class: 'lc-head' }, h('span', { class: 'lc-dot', 'aria-hidden': 'true' }), h('span', { class: 'lc-text' }, text)),
    badge ? h('span', { class: 'lc-badge', 'data-testid': 'lc-badge' }, badge) : null,
    said ? h('span', { class: 'sr-only' }, `. ${said}`) : null);
}

// A day as "27 Nov", with its year when it is not this year's ("30 Dec 2025").
function shortDay(iso) {
  const date = new Date(`${iso}T00:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return dates({ day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).format(date);
}

// Closed (Purchase orders): how the PO ended as far as Talentia's lists said, and since when they no longer show it; a
// send Talentia's lists do not show says what PO Boost knows of it. `src`: { ledger } (lib/ledger.js entry) or a send.
export function closedCell(ctx, src, { onCheck = null } = {}) {
  return liveCell(ctx, 'lc-closed', src, fillClosed, { onCheck });
}

function fillClosed(ctx, el) {
  const { src, onCheck } = cells.get(el);
  const life = src.ledger ? closedLife(src.ledger) : lifeOf(ctx, src);
  markCell(el, life);
  if (life.state) el.dataset.state = life.state;
  const day = (ts) => (ts ? displayDate(todayIso(new Date(ts)), getLanguage()) : '');
  const tip = life.hint ? t(life.hint.key, { ...shown(life.hint.params), when: day(life.hint.params.when) }) : '';
  if (tip) el.dataset.tip = tip;
  else delete el.dataset.tip;
  // A PO Talentia lists as received in full or closed (1.52) says its last receipt or closing day; one the ledger keeps,
  // since when Talentia's lists no longer show it.
  const note = src.ledger && !src.ledger.listedAs ? t('lc.closed.since', { when: day(src.ledger.goneAt) }) : life.note ? t(life.note.key, shown(life.note.params)) : '';
  const next = keepNext(ctx, el, life, onCheck, src.order);
  el.replaceChildren(cellTitle(life, tip), ...(note ? [h('div', { class: 'lc-note', 'data-testid': 'lc-note' }, note)] : []), ...(next ? [next] : []));
}

function fillCell(ctx, el) {
  const { src, onCheck } = cells.get(el);
  const life = lifeOf(ctx, src);
  markCell(el, life);
  // When the pointer rests on it (ui/tooltip.js), what matters at the PO's stage: its approval levels until the supplier
  // has it, then what this month's receipt state means. Screen readers get it with the cell's text.
  const approval = src.order && ctx.vdoc?.enabled ? ctx.vdoc.approval(src.order.number, src.order.company) : null;
  const tip = stateTip(el, life, src.order && stageOf(life) === 'approval' ? approvalTip(ctx, life, src) : null);
  const parts = [cellTitle(life, tip.replace(/\n/g, '. '))];
  if (src.order) parts.push(progressBar(life));
  // Locked in Talentia (1.48): said where its receipt would be entered.
  const locked = src.order && stageOf(life) === 'active' ? lockMark(ctx, src.order) : null;
  if (locked) parts.push(locked);
  if (life.who.length) {
    // VDoc cannot be read now: what it said last stays, dimmed and dated.
    const stale = approval && VDOC_FAILED.includes(ctx.vdoc.state.status);
    parts.push(h('div', { class: `lc-who${life.me ? ' me' : ''}${stale ? ' stale' : ''}`, 'data-testid': 'lc-who', title: stale ? t('lc.asOf', { time: timeOf(approval.at) }) : null },
      icon('clock', { size: 12 }), h('span', null, whoText(ctx, life.who))));
  } else if (life.note) {
    const loading = life.note.key === 'lc.note.vdocLoading';
    parts.push(h('div', { class: `lc-note${loading ? ' loading' : ''}`, 'data-testid': 'lc-note' }, loading ? dataWait(noteText(life.note), { testId: 'lc-wait' }) : null, h('span', null, noteText(life.note))));
  }
  const next = keepNext(ctx, el, life, onCheck, src.order);
  el.replaceChildren(...parts, ...(next ? [next] : []));
}

// ---------------------------------------------------------------- timeline

function markerIcon(status) {
  if (status === 'done') return icon('check', { size: 14 });
  if (status === 'attention') return icon('alert', { size: 14 });
  if (status === 'current') return h('span', { class: 'tl-pulse' });
  if (status === 'unknown') return h('span', { class: 'tl-q' }, '?');
  return null;
}

function stepTitle(s) {
  if (s.id === 'receipt' && s.status === 'current') return t(s.partial ? 'tl.receipt.partial' : 'tl.receipt.current');
  if (s.id === 'receipt' && s.status === 'done' && s.closed) return t('tl.receipt.closed');
  if (s.id === 'receipt' && s.marked) return t('tl.receipt.marked');
  if (s.id === 'receipt' && s.final) return t('tl.receipt.final');
  const key = `tl.${s.id}.${s.status}`;
  const text = t(key);
  return text === key ? t(`tl.${s.id}`) : text;
}

const detail = (text, cls = '') => (text ? h('div', { class: `tl-detail ${cls}`.trim() }, text) : null);

function stepDetails(ctx, life, s, { amounts = true } = {}) {
  switch (`${s.id}:${s.status}`) {
    case 'created:done': return [detail([t('tl.poNumber', { po: s.po }), s.poBoost ? t('tl.withPoBoost') : ''].filter(Boolean).join(' · '))];
    case 'created:attention': return [detail(t(`reason.${s.reason}`), 'warn-text')];
    case 'submitted:current': return [detail(t('tl.submitted.currentText'))];
    case 'submitted:attention': return [detail(t(`reason.${s.reason}`), 'warn-text')];
    case 'submitted:done': return [life.recordNeedsCheck ? detail(t('tl.recordCheck'), 'warn-text') : null];
    case 'approval:current':
      if (s.who?.length) {
        return [h('div', { class: `tl-detail tl-who${life.me ? ' me' : ''}`, 'data-testid': 'tl-who' }, icon('clock', { size: 13 }),
          h('span', null, whoText(ctx, s.who), s.since && !s.levels?.length ? h('span', { class: 'muted' }, ` · ${t('tl.since', { when: whenText(s.since) })}`) : null))];
      }
      return [detail(noteText(life.note), 'muted')];
    case 'approval:attention': return [detail(s.state, 'warn-text')];
    case 'approval:upcoming': return [detail(t('tl.approval.upcomingText'), 'muted')];
    case 'email:current':
      if (!s.who?.length) return [detail(noteText(life.note), 'muted')];
      return [h('div', { class: `tl-detail tl-who${life.me ? ' me' : ''}`, 'data-testid': 'tl-who' }, icon(life.me ? 'send' : 'clock', { size: 13 }),
        h('span', null, life.me ? t('tl.email.yourTurn') : whoText(ctx, s.who)))];
    case 'email:done': return [s.by ? detail(t('tl.by', { name: s.by })) : null];
    case 'email:upcoming': return [detail(t('tl.email.upcomingText'), 'muted')];
    case 'email:unknown': return [life.phase === 'approved' ? detail(noteText(life.note), 'muted') : null];
    // Its amounts, unless the page's key figures say them (`amounts` false, 1.62).
    case 'receipt:current': return [s.partial ? (amounts ? detail(t('tl.receivedOf', { received: money(s.received), amount: money(s.amount) })) : null) : detail(t('tl.receipt.waitText'))];
    case 'receipt:done': return [s.final ? detail(t('tl.receipt.finalText')) : s.closed ? detail(t('tl.receipt.closedText')) : amounts ? detail(t('tl.receivedAll', { amount: money(s.amount) })) : null];
    case 'receipt:upcoming': return [detail(t('tl.receipt.upcomingText'), 'muted')];
    case 'receipt:attention': return s.marked && amounts ? [detail(t('tl.receivedOf', { received: money(s.received), amount: money(s.amount) }), 'warn-text')] : [];
    default: return [];
  }
}

function levelStatus(ctx, l) {
  if (l.status === 'done') return l.at ? t('tl.level.doneOn', { when: whenText(l.at) }) : t('tl.level.done');
  if (l.status === 'current') {
    if (l.who.some((n) => ctx.vdoc?.isMe(n))) return t('tl.level.you');
    return l.since ? t('tl.level.waitingSince', { when: whenText(l.since) }) : t('tl.level.waiting');
  }
  if (l.status === 'attention') return l.decision || t('tl.level.refused');
  if (l.status === 'upcoming') return t('tl.level.next');
  return '—';
}

// Each approval level: its approver, where it stands, and that level's comments in VDoc.
function levelsList(ctx, s, comments) {
  return h('ol', { class: 'tl-levels', 'data-testid': 'tl-levels' }, ...s.levels.map((l) => {
    const name = l.name || l.who.join(', ') || '—';
    const delegate = l.status === 'current' && l.name && l.who.length && !l.who.some((w) => w === l.name) ? ` → ${l.who.join(', ')}` : '';
    return h('li', { class: `tl-level ${l.status}`, 'data-level': String(l.level), 'data-status': l.status },
      h('div', { class: 'tl-level-row' },
        h('span', { class: 'lv' }, t('vd.level', { n: l.level })),
        h('span', { class: 'nm' }, name + delegate),
        h('span', { class: 'st' }, levelStatus(ctx, l))),
      ...comments.filter((c) => c.level === l.level && c.text).map((c) => h('div', { class: 'tl-comment' }, `“${c.text}”`)));
  }));
}

// The whole life of a PO, step by step. `actions`: { [stepId]: [nodes] } shown under a step (create them once: a busy
// button stays busy across redraws); `comments`: VDoc's approver comments ({ level, text }).
// `extra`: more to show under a step ({ [step id]: node }), such as this month's receipt (ui/receipt-months.js).
// `amounts` false: what is received is not said again under its step (a PO's page says it in its key figures).
export function lifecycleTimeline(ctx, life, { actions = {}, comments = [], extra = {}, testId = 'po-timeline', amounts = true } = {}) {
  return h('ol', { class: 'tl', 'data-testid': testId, 'data-phase': life.phase }, ...life.steps.map((s) => {
    const acts = (actions[s.id] || []).filter(Boolean);
    return h('li', { class: `tl-step ${s.status}`, 'data-step': s.id, 'data-status': s.status },
      h('span', { class: 'tl-marker', 'aria-hidden': 'true' }, markerIcon(s.status)),
      h('div', { class: 'tl-body' },
        h('div', { class: 'tl-title' }, h('span', null, stepTitle(s)), h('span', { class: 'sr-only' }, ` (${t(`lc.status.${s.status}`)})`),
          s.at ? h('span', { class: 'tl-when' }, whenText(s.at)) : null),
        ...stepDetails(ctx, life, s, { amounts }).filter(Boolean),
        s.id === 'approval' && s.levels?.length ? levelsList(ctx, s, comments) : null,
        extra[s.id] || null,
        acts.length ? h('div', { class: 'tl-actions' }, ...acts) : null));
  }));
}
