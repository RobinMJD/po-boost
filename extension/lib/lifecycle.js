// The life of a purchase order from A to Z, the same on every screen: what is done, what happens now and who it waits
// for, and what comes next.
//
//   created    in Talentia, with a PO number
//   submitted  sent for approval ("Valider l'engagement"): Talentia status 8 "Workflow externe" (0 = being entered)
//   approval   VDoc's validation levels: step "Validation Niveau N", approvers of its "Circuit de signature".
//              Talentia's status 2 "Validé" once every level approved.
//   email      the requester sends the PO to the supplier (VDoc "Commande validée", step "Commande": "Préparation du mail
//              Commande", then "Envoyer le mail" → "Mail Commande envoyé")
//   receipt    receipts entered in Talentia: received amount against the ordered amount
//
// Pure: Talentia's row, PO Boost's send record and what VDoc says in; steps and a summary out. Texts are i18n keys.
// Talentia is the truth: PO Boost's own record only speaks for POs Talentia does not show.
import { autoReceived } from './auto-receipt.js';
import { isFinalVdocState, isMailVdocStage, samePerson } from './vdoc/service.js';
import { isVdocSend } from './vdoc/settings.js';
import { normalizeText } from './model.js';
import { poPeriod } from './pace.js';
import { todayIso } from './format.js';
import { isoDay } from './days.js';
import {
  addMonths, monthEnd, validationDate, inValidationWindow, daysLeftUntil, alertLevel, dayTimeLeft, receiptDueDay, missingDueDay, VALIDATION_DAY, ALERT_DAYS, YEAR_END_DAY,
} from './receipt-months.js';

export const STEP_IDS = Object.freeze(['created', 'submitted', 'approval', 'email', 'receipt']);
const KNOWN_STATUSES = new Set(['0', '8', '2']);
const REQUEST_RE = /demande de validation/i;
const REFUSED_RE = /refus|rejet|annul/i;

// Talentia ("2026-11-27 17:23:00.63", "2026-11-27"), VDoc ("26/11/2026 18:34") or a timestamp → { ts, time } in local
// time; `time` says whether the value had one. null when unreadable.
export function parseWhen(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? { ts: value, time: true } : null;
  const s = String(value ?? '').trim();
  let parts = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s);
  let y; let mo; let d; let hh; let mm;
  if (parts) [, y, mo, d, hh, mm] = parts;
  else {
    parts = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(s);
    if (!parts) return null;
    [, d, mo, y, hh, mm] = parts;
  }
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(hh || 0), Number(mm || 0));
  if (Number.isNaN(date.getTime()) || date.getMonth() !== Number(mo) - 1) return null;
  return { ts: date.getTime(), time: hh != null };
}

export const levelOf = (text) => Number((/niveau\s+(\d+)/i.exec(String(text || '')) || [])[1]) || null;

// Where VDoc is, from its state and step names (captured: level 1's validation, "Commande validée" and the final state;
// the refusal and the mail's later steps are Inferred from their names).
export function vdocStage(approval) {
  if (!approval) return null;
  const text = `${approval.state || ''} ${approval.step || ''}`;
  if (isFinalVdocState(approval.state)) return 'sent';
  if (REFUSED_RE.test(text)) return 'refused';
  if (isMailVdocStage(approval)) return 'email';
  if (/validation|valideur|niveau/i.test(text)) return 'approval';
  return text.trim() ? 'other' : null;
}

const decisionsOf = (history) => (Array.isArray(history) ? history.filter((d) => d && typeof d.decision === 'string') : []);

// The approval levels: the circuit's approvers, the current level and, when VDoc's history says so, who decided when.
// The level a PO is at comes from VDoc's step ("Validation Niveau N"), else from who VDoc says it waits for, else from
// the first state's name ("Attente Validation Direct Report" = level 1, Inferred).
export function approvalLevels(approval, { approved = false, history = null } = {}) {
  const circuit = (Array.isArray(approval?.approvers) ? approval.approvers : [])
    .map((a) => ({ level: Number(a?.level), name: String(a?.name || '').trim() }))
    .filter((a) => Number.isInteger(a.level) && a.level > 0 && a.name)
    .sort((a, b) => a.level - b.level);
  const waiting = Array.isArray(approval?.waitingFor) ? approval.waitingFor.filter(Boolean) : [];
  let current = null;
  if (!approved && approval) {
    current = levelOf(approval.step)
      || circuit.find((a) => waiting.some((w) => samePerson(w, a.name)))?.level
      || (/direct report/i.test(approval.state || '') ? 1 : null);
  }
  const decisions = decisionsOf(history);
  const byLevel = new Map();
  for (const d of decisions) {
    const n = levelOf(d.as);
    if (n) byLevel.set(n, d);
  }
  const request = decisions.find((d) => REQUEST_RE.test(d.decision));
  const numbers = new Set(circuit.map((a) => a.level));
  if (current) for (let n = 1; n <= current; n++) numbers.add(n);
  return [...numbers].sort((a, b) => a - b).map((n) => {
    const a = circuit.find((x) => x.level === n);
    const d = byLevel.get(n);
    let status = 'unknown';
    if (approved) status = 'done';
    else if (current) status = n < current ? 'done' : n === current ? 'current' : 'upcoming';
    if (status === 'current' && d && REFUSED_RE.test(d.decision)) status = 'attention';
    const previous = n > 1 ? byLevel.get(n - 1) : request;
    return {
      level: n, name: a?.name || '', status,
      who: status === 'current' ? (waiting.length ? waiting : a ? [a.name] : []) : [],
      at: status === 'done' || status === 'attention' ? parseWhen(d?.at) : null, by: d?.by || '', decision: d?.decision || '',
      since: status === 'current' ? parseWhen(previous?.at) : null,
    };
  });
}

const vdocNote = (vdoc) => ({
  signed_out: { key: 'lc.note.vdocSignedOut' }, other_user: { key: 'lc.note.vdocOtherUser' }, loading: { key: 'lc.note.vdocLoading' }, idle: { key: 'lc.note.vdocLoading' },
  unavailable: { key: 'lc.note.vdocError' }, error: { key: 'lc.note.vdocError' }, ok: { key: 'lc.note.notInVdoc' },
}[vdoc] || null);

const TONES = Object.freeze({
  attention: 'warn', entry: 'warn', refused: 'bad', approval: 'info', email: 'info', approved: 'ok', receipt: 'ok', partial: 'ok', done: 'ok',
  other: 'muted', unlisted: 'muted', maybeListed: 'muted', comparing: 'muted', notCompared: 'muted',
});

// `order`: Talentia's row (or null); `sent`: PO Boost's send record for it (or null); `approval`: what VDoc says
// (VdocService.approval: state, step, waitingFor, approvers); `history`: VDoc's decisions (order page) when read;
// `vdoc`: VDoc's reading status ('ok', 'loading', 'signed_out', …, 'disabled' when VDoc does not concern this PO);
// `compared`: for a send record without Talentia row, how far Talentia's lists could be compared ('none', 'loading',
// 'partial', 'full').
// `today` (ISO day): also says where an approved PO stands for this month's receipt (`month`, below), the PO's period
// being `period` ({ start, end }, or null: none known, or not looked at).
// `months`: the PO's receipt months (lib/receipt-months.js: marks and record), `validationDay`: the day of the month
// finance validates the previous month's receipts on.
export function poLifecycle({
  order = null, sent = null, approval = null, history = null, vdoc = 'disabled', isMe = () => false, compared = 'full', today = null, period = null,
  months = null, validationDay = VALIDATION_DAY, alertDays = ALERT_DAYS, receiptDue = { fyStart: 1, yearEndDay: YEAR_END_DAY }, now = Date.now(),
} = {}) {
  const life = order ? fromOrder({ order, sent, approval, history, vdoc }) : fromRecord({ sent, compared });
  const who = life.who || [];
  life.me = who.some((n) => isMe(n));
  life.tone = (life.phase === 'approval' || life.phase === 'email') && life.me ? 'you' : TONES[life.phase] || 'muted';
  if (life.phase === 'email' && life.me) life.title = { key: 'lc.phase.emailYou' };
  const checkable = sent && (life.phase === 'attention' || (!order && ['unlisted', 'maybeListed'].includes(life.phase)));
  life.next = life.phase === 'email' && life.me ? 'email' : life.phase === 'approval' && life.me ? 'approve' : checkable ? 'check' : null;
  life.byId = Object.fromEntries(life.steps.map((s) => [s.id, s]));
  if (order && today) applyMonth(life, order, period, today, months, validationDay, now, alertDays, receiptDue);
  return life;
}

function fromOrder({ order, sent, approval, history, vdoc }) {
  const status = String(order.status ?? '');
  const known = KNOWN_STATUSES.has(status);
  const stage = vdocStage(approval);
  const decisions = decisionsOf(history);
  const recordNeedsCheck = !!sent && sent.phase === 'needs_attention';
  const amount = Number(order.amount) || 0;
  const received = Number(order.received) || 0;

  const created = { id: 'created', status: 'done', at: parseWhen(order.createdAt) || parseWhen(sent?.sentAt), po: order.number, poBoost: !!sent };
  let submitted;
  if (status === '0') submitted = { id: 'submitted', status: recordNeedsCheck ? 'attention' : 'current', reason: recordNeedsCheck ? sent.reason || 'after_header' : null };
  else if (known) submitted = { id: 'submitted', status: 'done', at: parseWhen(decisions.find((d) => REQUEST_RE.test(d.decision))?.at) };
  else submitted = { id: 'submitted', status: 'unknown' };

  // VDoc may be ahead of Talentia (its write-back), never the other way round.
  const approved = status === '2' || stage === 'email' || stage === 'sent';
  const levels = approval || approved ? approvalLevels(approval, { approved, history: decisions }) : [];
  const current = levels.find((l) => l.status === 'current' || l.status === 'attention') || null;
  const circuitKnown = levels.length > 0 && levels.every((l) => l.name);
  const waiting = Array.isArray(approval?.waitingFor) ? approval.waitingFor.filter(Boolean) : [];
  let approvalStep;
  if (!known) approvalStep = { id: 'approval', status: 'unknown', levels: [] };
  else if (status === '0') approvalStep = { id: 'approval', status: 'upcoming', levels };
  else if (stage === 'refused') approvalStep = { id: 'approval', status: 'attention', state: approval.state, levels };
  else if (approved) approvalStep = { id: 'approval', status: 'done', at: parseWhen(order.raw?.dateValidation), levels };
  else {
    approvalStep = {
      id: 'approval', status: 'current', levels, level: current?.level || null, of: circuitKnown ? levels.length : null,
      who: waiting.length ? waiting : current?.who || [], since: current?.since || null,
    };
  }

  let email;
  if (!known || approvalStep.status === 'unknown') email = { id: 'email', status: 'unknown' };
  else if (approvalStep.status !== 'done') email = { id: 'email', status: 'upcoming' };
  else if (stage === 'sent') {
    const d = [...decisions].reverse().find((x) => isVdocSend(x.decision) || isFinalVdocState(x.decision));
    email = { id: 'email', status: 'done', at: parseWhen(d?.at), by: d?.by || '' };
  } else if (stage === 'email' || stage === 'other') email = { id: 'email', status: 'current', who: waiting };
  else email = { id: 'email', status: 'unknown' };

  const closed = order.raw?.isSolde === true || order.raw?.isSolde === 'true';
  let receipt;
  if (!known) receipt = { id: 'receipt', status: 'unknown', received, amount };
  else if (closed || (amount > 0 && received >= amount - 0.005)) receipt = { id: 'receipt', status: 'done', received, amount, closed: closed && received < amount - 0.005 };
  else if (received > 0) receipt = { id: 'receipt', status: 'current', received, amount, partial: true };
  else if (email.status === 'done') receipt = { id: 'receipt', status: 'current', received, amount };
  else receipt = { id: 'receipt', status: 'upcoming', received, amount };

  let phase;
  if (!known) phase = 'other';
  else if (submitted.status === 'attention') phase = 'attention';
  else if (submitted.status === 'current') phase = 'entry';
  else if (approvalStep.status === 'attention') phase = 'refused';
  else if (approvalStep.status === 'current') phase = 'approval';
  else if (receipt.status === 'done') phase = 'done';
  else if (receipt.partial) phase = 'partial';
  else if (email.status === 'current') phase = 'email';
  else if (email.status === 'unknown') phase = 'approved';
  else phase = 'receipt';

  const who = phase === 'approval' ? approvalStep.who : phase === 'email' ? email.who : [];
  let title;
  if (phase === 'approval' && approvalStep.level && approvalStep.of > 1) title = { key: 'lc.phase.approvalOf', params: { n: approvalStep.level, of: approvalStep.of } };
  else if (phase === 'approval' && approvalStep.level > 1) title = { key: 'lc.phase.approvalLevel', params: { n: approvalStep.level } };
  else if (phase === 'other') title = { key: 'lc.phase.other', params: { label: order.statusLabel || status || '—' } };
  else title = { key: `lc.phase.${phase}` };

  let note = null;
  if (phase === 'attention') note = { key: `reason.${submitted.reason}` };
  else if (phase === 'entry') note = { key: 'lc.note.entry' };
  else if (phase === 'refused') note = { text: approval.state };
  // Approved: what VDoc has yet to say is the supplier e-mail, not who approves.
  else if (phase === 'approved') note = vdoc === 'ok' ? { key: 'lc.note.emailUnknown' } : vdoc === 'signed_out' ? { key: 'lc.note.emailSignedOut' } : vdocNote(vdoc);
  else if ((phase === 'approval' || phase === 'email') && !who.length) note = vdocNote(vdoc);
  else if (phase === 'partial') note = { key: 'lc.note.partial', params: { received, amount } };
  else if (phase === 'receipt') note = { key: 'lc.note.awaitingReceipt' };
  else if (phase === 'done' && receipt.closed) note = { key: 'lc.note.closed' };

  return {
    phase, title, who, note, docId: approval?.docId || null, task: approval?.task || null, recordNeedsCheck: recordNeedsCheck && status !== '0',
    steps: [created, submitted, approvalStep, email, receipt],
  };
}

// A send record Talentia's lists do not show: what PO Boost knows, and why it may not be there.
function fromRecord({ sent, compared }) {
  const steps = STEP_IDS.map((id) => ({ id, status: 'unknown', levels: [] }));
  if (!sent) return { phase: 'other', title: { key: 'lc.phase.other', params: { label: '—' } }, who: [], note: null, docId: null, steps };
  const attention = sent.phase === 'needs_attention' || !sent.poNumber;
  steps[0] = sent.poNumber
    ? { id: 'created', status: 'done', at: parseWhen(sent.sentAt), po: sent.poNumber, poBoost: true }
    : { id: 'created', status: 'attention', reason: sent.reason || 'header_unknown', poBoost: true };
  if (attention) {
    if (sent.poNumber) steps[1] = { id: 'submitted', status: 'attention', reason: sent.reason || 'after_header' };
    return { phase: 'attention', title: { key: 'lc.phase.attention' }, who: [], note: { key: `reason.${sent.reason || 'after_header'}` }, docId: null, steps };
  }
  steps[1] = { id: 'submitted', status: 'done', at: parseWhen(sent.sentAt) };
  const phase = { none: 'notCompared', loading: 'comparing', partial: 'maybeListed' }[compared] || 'unlisted';
  const seen = sent.lastSeen;
  const note = phase === 'unlisted' && seen?.at
    ? { key: 'lc.note.lastSeen', params: { when: seen.at, status: seen.statusLabel || seen.status || '—', received: Number(seen.received) || 0, amount: Number(seen.amount) || 0 } }
    : { key: `lc.note.${phase}` };
  return { phase, title: { key: `lc.phase.${phase}` }, who: [], note, docId: null, steps };
}

// A record imported from a file is only what that file says: it is Talentia's PO of that number only when that PO is the
// one it describes (same supplier, description and amount).
function describes(e, o) {
  const d = e?.draft;
  if (!d) return false;
  const cents = (v) => Math.round(Number(v) * 100);
  const amountOk = e.amount == null || o.amount == null || Math.abs(cents(e.amount) - cents(o.amount)) <= 1;
  return String(o.supplierCode || '').toUpperCase() === String(d.supplier?.code || '').toUpperCase()
    && normalizeText(o.description) === normalizeText(d.description) && amountOk;
}

// ---------------------------------------------------------------- this month's receipt

const APPROVED_PHASES = new Set(['approved', 'email', 'receipt', 'partial', 'done']);
const flag = (v) => v === true || v === 'true';

// Where an approved PO stands for this month's receipt (`today`: ISO day; `period`: { start, end } or null), from
// Talentia's list row and the PO's receipt months (`months`, lib/receipt-months.js), in this order:
//   'blocked'     Talentia blocks it
//   'auto'        Talentia receives it itself when its invoice comes in (1.78, lib/auto-receipt.js): never by hand
//   'complete'    all received, or closed
//   'received'    its last receipt is dated this month
//   'missing'     from the 1st to `validationDay` only: nothing received last month (its last receipt is older), not
//                 marked not required for it, and expected then (approved before it ended, its period covering it)
//   'notRequired' this month marked not required (a receipt dated this month wins)
//   'notStarted'  its period starts after this month
//   'late'        its period ended before this month, something still to receive
//   'due'         nothing received yet this month
// Null before approval, and while sending it to the supplier is the next step.
export function monthState({ phase, order, period = null, today, months = null, validationDay = VALIDATION_DAY }) {
  if (!APPROVED_PHASES.has(phase) || !order) return null;
  if (flag(order.raw?.isBloque)) return 'blocked';
  if (phase === 'done') return 'complete';
  if (autoReceived(order)) return 'auto';
  if (phase === 'email') return null;
  const month = String(today).slice(0, 7);
  const last = isoDay(order.raw?.dateReception);
  if (last && last.slice(0, 7) === month && (Number(order.received) || 0) > 0) return 'received';
  if (missedLastMonth({ order, period, today, months, validationDay, last })) return 'missing';
  if (months?.nr?.[month]) return 'notRequired';
  if (period?.start && period.start.slice(0, 7) > month) return 'notStarted';
  if (period?.end && period.end.slice(0, 7) < month) return 'late';
  return 'due';
}

// Last month's receipt missing while it can still be entered (from the 1st to the validation day): none since its
// start (the last receipt is older), not marked not required, and expected then: approved before last month ended, its
// period (when known) covering it.
function missedLastMonth({ order, period, today, months, validationDay, last }) {
  if (!inValidationWindow(today, validationDay)) return false;
  const prev = addMonths(String(today).slice(0, 7), -1);
  if (months?.nr?.[prev] || months?.got?.[prev]) return false;
  if (last && last.slice(0, 7) >= prev) return false;
  const approvedOn = isoDay(order.raw?.dateValidation) || isoDay(order.date);
  if (!approvedOn || approvedOn > monthEnd(prev)) return false;
  if (period?.start && period.start.slice(0, 7) > prev) return false;
  if (period?.end && period.end.slice(0, 7) < prev) return false;
  return true;
}

const MONTH_TONES = Object.freeze({
  blocked: 'bad', complete: 'ok', received: 'ok', missing: 'bad', notRequired: 'muted', notStarted: 'muted', late: 'bad', due: 'warn', auto: 'muted',
});
// A receipt still due this month, by how pressing it is (1.57, lib/receipt-months.js alertLevel): green, yellow, orange,
// red; each with its advice (`life.advice`), none at first. Past the fiscal year's earlier deadline (1.58): 'overdue', red.
const DUE_TONES = Object.freeze({ calm: 'ok', prepare: 'caution', soon: 'warn', urgent: 'bad', overdue: 'bad' });

// The month state, its tone, a title that says it (a complete PO keeps its own), and what it means (`hint`, on hover).
// Dates in params: `dueBy` the month's last day, `until` the day finance validates (this month's receipts for one
// received, last month's for one missing), `from` the 1st of next month, `marked` the day this month was marked not
// required; `prev` last month; `daysLeft` days left until it is due, today included. Due by the month's last day, or in
// the fiscal year's last month by an earlier day (1.58, `receiptDue`: { fyStart, yearEndDay }; `yearEnd` then). Still
// due: `level` how pressing it is (`alertDays`: the user's thresholds), said in its tone, its title (the days left, from
// yellow on) and its advice; 'overdue' once that earlier day is past. On the day it is due (Paris time, 1.54), the time
// left instead: hours, then minutes (lib/receipt-months.js dayTimeLeft at `now`).
function applyMonth(life, order, period, today, months, validationDay, now = Date.now(), alertDays = ALERT_DAYS, receiptDue = {}) {
  // `period` false: no period at all (the pace against time turned off); null: the one the PO's description or dates give.
  const p = period === false ? null : period?.start && period?.end ? period : poPeriod(order, null);
  life.month = monthState({ phase: life.phase, order, period: p, today, months, validationDay });
  life.auto = autoReceived(order);
  if (!life.month) return;
  const received = Number(order.received) || 0;
  const amount = Number(order.amount) || 0;
  const month = String(today).slice(0, 7);
  const prev = addMonths(month, -1);
  const dueBy = receiptDueDay(month, receiptDue);
  const daysLeft = daysLeftUntil(today, dueBy);
  const marked = months?.nr?.[month] ? new Date(months.nr[month]) : null;
  const params = {
    month, mon: month, prev, prevMon: prev, received, amount, left: Math.max(0, Math.round((amount - received) * 100) / 100),
    last: isoDay(order.raw?.dateReception), by: String(order.raw?.receptionBy || ''), start: p?.start || '', end: p?.end || '',
    dueBy, yearEnd: dueBy !== monthEnd(month), until: validationDate(life.month === 'missing' ? prev : month, validationDay), from: `${addMonths(month, 1)}-01`,
    marked: marked ? todayIso(marked) : '',
    n: daysLeft, daysLeft,
  };
  // Last month's receipt missing (1.61): said due by `safe` (missingDueDay), overdue after it (`late`); what finance
  // does around its day stays in the hover.
  if (life.month === 'missing') {
    params.safe = missingDueDay(prev, receiptDue, validationDay);
    params.late = today > params.safe;
  }
  life.level = life.month !== 'due' ? null : daysLeft < 1 ? 'overdue' : alertLevel(daysLeft, alertDays);
  if (life.tone !== 'you') life.tone = life.level ? DUE_TONES[life.level] : MONTH_TONES[life.month];
  // Counted (`count`): "12 days left"; on the day it is due, "5 hours left", then "40 minutes left" (`unit`).
  const counted = life.level && life.level !== 'calm';
  const left = counted && today === dueBy ? dayTimeLeft(dueBy, now) : null;
  if (life.month !== 'complete') {
    life.title = !counted ? { key: life.month === 'missing' && params.late ? 'lc.month.missingLate' : `lc.month.${life.month}`, params }
      : life.level === 'overdue' ? { key: 'lc.month.overdue', params }
        : left ? { key: left.unit === 'hours' ? 'lc.month.dueSoonHours' : 'lc.month.dueSoonMinutes', params, count: left.n, unit: left.unit }
          : { key: 'lc.month.dueSoon', params, count: daysLeft, unit: 'days' };
  }
  const closed = life.month === 'complete' && received < amount - 0.005;
  const hint = closed ? 'closed' : life.level === 'overdue' ? 'overdue' : life.month === 'due' && params.yearEnd ? 'dueYearEnd' : life.month;
  life.hint = { key: `lc.hint.${hint}`, params };
  // The fiscal year's last month (1.74.0 fix): due earlier because finance closes the year, not because of the accruals.
  life.advice = counted ? { key: `lc.advice.${life.level}${life.level === 'urgent' && params.yearEnd ? 'YearEnd' : ''}`, params } : null;
}

// The groups a PO's lifecycle puts it in (Home's counts, quick search): waiting for the user ('you': their approval or the
// supplier e-mail), in approval, being entered in Talentia, approved and still to receive, its receipt due, or needing
// attention (refused, or a send to check).
export function showOf(life) {
  const out = new Set();
  if (life?.tone === 'you') out.add('you');
  if (life?.phase === 'approval') out.add('approval');
  if (life?.phase === 'entry') out.add('entry');
  if (['approved', 'email', 'receipt', 'partial'].includes(life?.phase)) out.add('receive');
  if (life?.month === 'due' || life?.month === 'late' || life?.month === 'missing') out.add('due');
  if (['attention', 'refused'].includes(life?.phase)) out.add('attention');
  return out;
}

// PO Boost's send records against Talentia's lists, by PO number in the same company (and, for a record imported from a
// file, only the PO it describes). History is newest first: an older record of the same PO is left out. byOrder:
// Talentia row → record; unmatched: records Talentia does not show.
export function matchSentRecords(history = [], orders = []) {
  const byNumber = new Map();
  for (const o of orders) {
    const list = byNumber.get(String(o.number)) || [];
    list.push(o);
    byNumber.set(String(o.number), list);
  }
  const byOrder = new Map();
  const unmatched = [];
  for (const e of history) {
    const company = e?.draft?.company || e?.company || '';
    const o = e?.poNumber
      ? (byNumber.get(String(e.poNumber)) || []).find((x) => (!company || !x.company || x.company === company) && (!e.importedAt || describes(e, x)))
      : null;
    if (!o) unmatched.push(e);
    else if (!byOrder.has(o)) byOrder.set(o, e);
  }
  return { byOrder, unmatched };
}

const LAST_SEEN_REFRESH_MS = 12 * 3600 * 1000;

// The records with Talentia's latest view of their PO (status, amounts), so that once a PO leaves Talentia's open lists
// (fully received, closed) "On this computer" can still say how it was last seen. null when nothing changed.
export function withLastSeen(history, orders, now = Date.now()) {
  if (!Array.isArray(history) || !history.length) return null;
  const { byOrder } = matchSentRecords(history, orders);
  const rowOf = new Map([...byOrder].map(([o, e]) => [e, o]));
  let changed = false;
  const next = history.map((e) => {
    const o = rowOf.get(e);
    if (!o) return e;
    const view = { status: String(o.status ?? ''), statusLabel: o.statusLabel || '', amount: Number(o.amount) || 0, received: Number(o.received) || 0 };
    const prev = e.lastSeen || {};
    const same = prev.status === view.status && prev.statusLabel === view.statusLabel && prev.amount === view.amount && prev.received === view.received;
    if (same && now - (Number(prev.at) || 0) < LAST_SEEN_REFRESH_MS) return e;
    changed = true;
    return { ...e, lastSeen: { ...view, at: now } };
  });
  return changed ? next : null;
}
